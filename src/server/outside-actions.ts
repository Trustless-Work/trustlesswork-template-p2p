import "server-only"

import { actionsOf, type ChainAction } from "@/domain/escrow-events"
import { isPayoutAction } from "@/domain/money-movements"
import {
  classifyOutsideAction,
  F13_VERIFIED_STEPS,
  type OutsideAction,
  type OutsideEffect,
  signerRoleOf,
} from "@/domain/outside-action"
import { db } from "@/lib/db"
import { serverEnv } from "@/lib/env/server"
import { describeError, type Logger } from "@/lib/logger"
import { readTransactionSource } from "@/lib/stellar-network"
import { trustlessWork } from "@/lib/trustless-work/client"
import type { EscrowEvent } from "@/lib/trustless-work/schemas"
import type { StellarContractAddress } from "@/types"

import {
  confirmEscrowTransaction,
  recordOutsidePayout,
} from "./escrow-transactions"
import {
  adoptTransaction,
  raiseIntegrityAlert,
  verifyPartyDispute,
} from "./integrity"

/** Why step 3 did not finish: a chain read has not shown it yet. Never an alert. */
export type OutsidePending =
  /** A party's dispute whose escrow does not read disputed yet. */
  | "OUTSIDE_ACTION_NOT_VERIFIED"
  /** An alerted payout whose Horizon effects are not readable yet: its money rows wait. */
  | "OUTSIDE_PAYOUT_UNREAD"
  /** An event with no signer in its payload whose transaction Horizon has not shown yet. */
  | "SIGNER_UNREAD"

const PAYOUT_EFFECTS: readonly OutsideEffect[] = [
  "APPROVE_AND_RELEASE",
  "RESOLVE_DISPUTE",
  "WITHDRAW_EXCESS",
]

export interface OutsideContext {
  readonly order: OutsideAction["order"] & { readonly id: string }
  readonly escrow: { readonly id: string }
  readonly contractId: StellarContractAddress
  /** The order's own transactions (built by the app or adopted before): never judged. */
  readonly own: ReadonlySet<string>
  readonly requestId: string
  readonly log: Logger
}

/** Who signed it: the payload's field, else the transaction's source account on Horizon. */
async function signerOf(action: ChainAction): Promise<string> {
  return action.signerAddress ?? (await readTransactionSource(action.txHash))
}

function factsOf(action: ChainAction, contractId: string) {
  return {
    txHash: action.txHash,
    eventKind: action.kinds.join("+").slice(0, 64),
    contractId,
  }
}

async function hasMoneyRows(orderId: string, txHash: string): Promise<boolean> {
  const row = await db.moneyMovement.findFirst({
    where: { orderId, txHash },
    select: { id: true },
  })
  return row !== null
}

/** One transaction the app did not send: skip, adopt and apply, or alert (research.md §7). */
async function judge(
  action: ChainAction,
  ctx: OutsideContext,
  pending: Set<OutsidePending>
): Promise<void> {
  const { order, escrow, contractId, requestId, log } = ctx
  // Anyone may deposit: a flood of deposits reads no signer and writes nothing here (FR-031).
  if (action.effect === "DEPOSIT" || action.effect === "TTL_EXTENSION") return

  let signerAddress: string
  try {
    signerAddress = await signerOf(action)
  } catch (error) {
    log.warn("reconcile.signer_unread", {
      orderId: order.id,
      txHash: action.txHash,
      ...describeError(error),
    })
    pending.add("SIGNER_UNREAD")
    return
  }
  const wallets = serverEnv.escrow.platformAddresses
  const signerRole = signerRoleOf(signerAddress, order, wallets)
  if (signerRole === "stranger") {
    log.info("reconcile.foreign_actor", {
      orderId: order.id,
      kinds: action.kinds,
      txHash: action.txHash,
    })
    return
  }

  if (action.effect === null) {
    // A kind not seen on testnet, signed by a role: the operator looks, nothing is held.
    await raiseIntegrityAlert(
      order.id,
      "OUTSIDE_ACTION_UNVERIFIED",
      { ...factsOf(action, contractId), signerRole, reason: "UNKNOWN_KIND" },
      { hold: false, requestId }
    )
    return
  }

  const verdict = classifyOutsideAction({
    effect: action.effect,
    signerAddress,
    order,
    wallets,
    at: action.closedAt,
    verifiers: F13_VERIFIED_STEPS,
  })
  if ("skip" in verdict) return

  if ("accept" in verdict) {
    // F-13 verifies one step: a party's dispute (F13_VERIFIED_STEPS).
    if (verdict.accept !== "PARTY_DISPUTE") {
      throw new Error(`${verdict.accept} has no verifier yet`)
    }
    if (!(await verifyPartyDispute(contractId, signerRole))) {
      log.info("reconcile.dispute_not_verified", {
        orderId: order.id,
        txHash: action.txHash,
      })
      pending.add("OUTSIDE_ACTION_NOT_VERIFIED")
      return
    }
    if (signerRole !== "buyer" && signerRole !== "seller") return
    const adopted = await adoptTransaction({
      orderId: order.id,
      escrowId: escrow.id,
      contractId,
      action: "DISPUTE",
      signer: { role: signerRole, address: signerAddress },
      txHash: action.txHash,
      ledgerSeq: BigInt(action.ledgerSeq),
      closedAt: action.closedAt,
      requestId,
    })
    await confirmEscrowTransaction(adopted.id, { requestId })
    return
  }

  await raiseIntegrityAlert(
    order.id,
    verdict.alert,
    { ...factsOf(action, contractId), signerRole },
    { hold: verdict.hold, requestId }
  )
  if (
    isPayoutAction(action.effect) &&
    !(await hasMoneyRows(order.id, action.txHash))
  ) {
    const recorded = await recordOutsidePayout(
      {
        orderId: order.id,
        txHash: action.txHash,
        action: action.effect,
        ledger: action.ledgerSeq,
      },
      { requestId }
    )
    if (!recorded) pending.add("OUTSIDE_PAYOUT_UNREAD")
  }
}

/**
 * Step 3 of `reconcileOrder` (#59 T046): every transaction of the events read that the order did not
 * send, judged as one action (the events of one transaction together). Returns what is not
 * readable yet, and whether a payout was among the events read.
 */
export async function judgeOutsideActions(
  events: readonly EscrowEvent[],
  ctx: OutsideContext
): Promise<{ pending: Set<OutsidePending>; hasPayout: boolean }> {
  const pending = new Set<OutsidePending>()
  const actions = actionsOf(events)
  for (const action of actions) {
    if (ctx.own.has(action.txHash)) continue
    await judge(action, ctx, pending)
  }
  const hasPayout = actions.some(
    ({ effect }) => effect !== null && PAYOUT_EFFECTS.includes(effect)
  )
  return { pending, hasPayout }
}

/**
 * FR-031: when a flood cut the events read, the escrow's own state still shows a release. A release
 * nobody read is judged from the chain: only the escrow's release signer can release, so it is that
 * role's action, alerted with no transaction (`RELEASED_UNREAD`). Its money rows need the
 * transaction: the balance check (step 5) reports what is missing.
 */
export async function checkUnreadRelease(ctx: OutsideContext): Promise<void> {
  const { order, contractId, requestId, log } = ctx
  const onChain = await trustlessWork().readOnChainEscrow(contractId)
  if (!onChain.released) return
  const [releaseSigner] = onChain.roles.releaseSigners
  const verdict = classifyOutsideAction({
    effect: "APPROVE_AND_RELEASE",
    signerAddress: releaseSigner ?? "",
    order,
    wallets: serverEnv.escrow.platformAddresses,
    at: new Date(),
    verifiers: new Set(),
  })
  if (!("alert" in verdict)) return
  log.warn("reconcile.release_unread", { orderId: order.id })
  await raiseIntegrityAlert(
    order.id,
    verdict.alert,
    {
      txHash: null,
      contractId,
      signerRole: signerRoleOf(
        releaseSigner ?? "",
        order,
        serverEnv.escrow.platformAddresses
      ),
      reason: "RELEASED_UNREAD",
    },
    { hold: verdict.hold, requestId }
  )
}
