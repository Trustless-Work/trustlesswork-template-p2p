import "server-only"

import { isFinalState } from "@/domain/order-state-machine"
import {
  disputeReason,
  nextSettlementStep,
  type SettlementChain,
  type SettlementStep,
} from "@/domain/settlement"
import type {
  Escrow,
  EscrowTransaction,
  Order,
  Prisma,
} from "@/generated/prisma/client"
import type { EscrowAction, SettlementIntent } from "@/generated/prisma/enums"
import { ApiError } from "@/lib/api/api-error"
import { db } from "@/lib/db"
import { serverEnv } from "@/lib/env/server"
import { createLogger, describeError, type Logger } from "@/lib/logger"
import { readInvocation } from "@/lib/stellar-transaction"
import { trustlessWork } from "@/lib/trustless-work/client"
import { isEscrowServiceError } from "@/lib/trustless-work/errors"
import { type DecimalAmount, isStellarContractAddress } from "@/types"

import {
  applyStepEffect,
  confirmEscrowTransaction,
  intentActor,
  storeBuilt,
} from "./escrow-transactions"
import { raiseIntegrityAlert } from "./integrity"
import { moveOrder } from "./order-transitions"
import {
  type ExpectedCall,
  hasSettlementKeys,
  orderDispute,
  orderResolveToSeller,
  platformSubmit,
} from "./platform-signer"
import { reconcileOrder } from "./reconciliation"

/**
 * What one visit came to (the scheduler's `LimitOutcome`): `settled` when the order reached
 * `CANCELLED` or, for a party's dispute that won, `IN_DISPUTE`; `waiting` otherwise.
 */
export type SettlementOutcome = "settled" | "waiting"

interface SettlementOptions {
  readonly requestId: string
  readonly now?: Date
}

type SettlingOrder = Order & {
  readonly escrow: Escrow | null
  readonly escrowTransactions: (EscrowTransaction & {
    readonly transitions: readonly { readonly id: string }[]
  })[]
}

const DEPOSIT_ACTIONS: readonly EscrowAction[] = ["DEPLOY", "FUND"]
const OPEN = ["BUILT", "SUBMITTED"] as const

function loadOrder(orderId: string): Promise<SettlingOrder> {
  return db.order.findUniqueOrThrow({
    where: { id: orderId },
    include: {
      escrow: true,
      escrowTransactions: {
        include: { transitions: { select: { id: true }, take: 1 } },
        orderBy: { builtAt: "asc" },
      },
    },
  })
}

const isPlatformRow = (row: EscrowTransaction, action: EscrowAction) =>
  row.signerRole === "PLATFORM" && row.action === action

/**
 * Whether a party's dispute on this escrow was already judged as sent after the intent: refused by
 * the lock and alerted without a hold (FR-020). Only one dispute can stand on an escrow.
 */
async function isDisputeJudgedLate(orderId: string): Promise<boolean> {
  const alert = await db.auditLog.findFirst({
    where: {
      action: "INTEGRITY_ALERT",
      entityType: "Order",
      entityId: orderId,
      errorCode: "OUTSIDE_ACTION_NOT_ALLOWED",
      metadata: { path: ["eventKind"], string_contains: "tw_dispute" },
    },
    select: { id: true },
  })
  return alert !== null
}

/**
 * Under the order's lock (`storeBuilt`, `claimAndSend`): the settlement is still this one, and its
 * platform step was not sent already. A run that read the chain before another run's step landed
 * would otherwise build and send it twice (T009).
 */
function stillSettling(intent: SettlementIntent, action?: EscrowAction) {
  return async (order: Order, tx?: Prisma.TransactionClient) => {
    if (order.settlementIntent !== intent || isFinalState(order.state)) {
      throw new ApiError(409, "ORDER_CHANGED", "The settlement changed")
    }
    if (!tx || !action) return
    const taken = await tx.escrowTransaction.findFirst({
      where: {
        orderId: order.id,
        action,
        signerRole: "PLATFORM",
        status: { in: ["SUBMITTED", "CONFIRMED"] },
      },
      select: { id: true },
    })
    if (taken) {
      throw new ApiError(409, "SETTLEMENT_STEP_TAKEN", `${action} already sent`)
    }
  }
}

/**
 * Builds (or takes the live build that still serves, after a crash) and sends one platform step:
 * the platform wallet's dispute, or the settlement resolver's resolve of `balance` to the seller.
 * Checked on the decoded XDR against the order in the database before signing (FR-014).
 */
async function sendPlatformStep(
  order: SettlingOrder & { readonly escrow: Escrow },
  intent: SettlementIntent,
  step:
    | { action: "DISPUTE" }
    | { action: "RESOLVE_DISPUTE"; balance: DecimalAmount },
  { requestId, now }: Required<SettlementOptions>,
  log: Logger
): Promise<void> {
  const wallets = serverEnv.escrow.platformAddresses
  if (!wallets || !hasSettlementKeys()) {
    log.warn("settlement.keys_missing", { orderId: order.id })
    return
  }
  const { action } = step
  const signer =
    action === "DISPUTE" ? wallets.platform : wallets.settlementResolver
  const isExpected: ExpectedCall =
    action === "DISPUTE"
      ? orderDispute("CANCELLATION")
      : orderResolveToSeller(step.balance)
  const serves = (row: EscrowTransaction) =>
    row.unsignedXdr !== null &&
    isExpected(readInvocation(row.unsignedXdr), order)
  const contractId = order.escrow.contractId
  if (!isStellarContractAddress(contractId)) {
    throw new Error("A recorded escrow has no contract address")
  }

  let row = order.escrowTransactions.find(
    (candidate) =>
      isPlatformRow(candidate, action) &&
      candidate.status === "BUILT" &&
      candidate.signerAddress === signer &&
      candidate.expiresAt.getTime() > now.getTime() &&
      serves(candidate)
  )
  if (!row) {
    const built =
      action === "DISPUTE"
        ? await trustlessWork().buildDispute({
            contractId,
            signer,
            reason: disputeReason("CANCELLATION", order.id),
          })
        : await trustlessWork().buildResolveDispute({
            contractId,
            disputeResolver: signer,
            distributions: [
              { address: order.sellerAddress, amount: step.balance },
            ],
          })
    const stored = await storeBuilt(
      order.id,
      {
        action,
        unsignedXdr: built.unsignedXdr,
        signer: { role: "platform", userId: null, address: signer },
        contractId,
        escrowId: order.escrow.id,
      },
      { requestId, assertAllowed: stillSettling(intent, action), serves }
    )
    row = { ...stored.transaction, transitions: [] }
  }
  const sent = await platformSubmit(row.id, {
    requestId,
    now,
    isExpected,
    assertOrder: (current) => {
      if (current.settlementIntent !== intent || isFinalState(current.state)) {
        throw new ApiError(409, "ORDER_CHANGED", "The settlement changed")
      }
    },
  })
  log.info("settlement.step_sent", {
    orderId: order.id,
    action,
    txHash: row.txHash,
    outcome: sent.outcome,
  })
}

/** The escrow as the chain reads it now (2 calls): never the read-model (OD-T11). */
async function readChain(
  contractId: string,
  isPartyDispute: (isDisputed: boolean) => Promise<boolean>
): Promise<SettlementChain> {
  if (!isStellarContractAddress(contractId)) {
    throw new Error("A recorded escrow has no contract address")
  }
  const onChain = await trustlessWork().readOnChainEscrow(contractId)
  const balance = await trustlessWork().readOnChainBalance(contractId)
  return {
    balance,
    isDisputed: onChain.dispute.isDisputed,
    isResolved: onChain.dispute.resolved,
    isReleased: onChain.released,
    isPartyDisputeBeforeIntent: await isPartyDispute(
      onChain.dispute.isDisputed
    ),
  }
}

/**
 * #77 (plan "advanceSettlement", FR-013–FR-020): one step of an accepted cancellation or timeout,
 * derived again on every visit from the rows and the chain (`nextSettlementStep`), so a crash at any
 * point resumes without repeating a landed step (FR-017). At most 5 Trustless Work calls a visit:
 * the chain (2), then a build and a send (2), or the resolve's chain read (1) for the move.
 * - The order's open transactions are settled by hash first (no key). A deposit build that ended
 *   may have run the deposit checks (their calls): the visit stops there.
 * - Dispute (platform wallet, `CANCELLATION <orderId>`), then resolve (settlement resolver, the
 *   balance just read, all to the seller), then the resolve's effect moves the order (Shared).
 * - A party's dispute on the escrow, not ours and not judged yet → `reconcileOrder` judges it in
 *   ledger order: before the intent it wins (`IN_DISPUTE`, the intent dropped); after it, it is
 *   alerted without a hold and the settlement resolves it to the seller (FR-020, research §8.3).
 * - `unexpected_balance`, `resolved_elsewhere`: one integrity alert per order, then it waits. Never
 *   a signature, never a move (FR-018).
 */
export async function advanceSettlement(
  orderId: string,
  { requestId, now = new Date() }: SettlementOptions
): Promise<SettlementOutcome> {
  const log = createLogger({ requestId, action: "settlement.advance" })
  const before = await loadOrder(orderId)
  if (
    before.settlementIntent === null ||
    isFinalState(before.state) ||
    before.holdAt
  ) {
    return "waiting"
  }

  let depositEnded = false
  for (const row of before.escrowTransactions) {
    if (!OPEN.includes(row.status as (typeof OPEN)[number])) continue
    const { status } = await confirmEscrowTransaction(row.id, {
      requestId,
      deferSteps: true,
    })
    if (status !== row.status && DEPOSIT_ACTIONS.includes(row.action)) {
      depositEnded = true
    }
  }
  if (depositEnded) return "waiting"

  const order = await loadOrder(orderId)
  const intent = order.settlementIntent
  if (intent === null || isFinalState(order.state)) return "waiting"
  const rows = order.escrowTransactions
  const resolve = rows.find(
    (row) =>
      isPlatformRow(row, "RESOLVE_DISPUTE") &&
      row.status === "CONFIRMED" &&
      row.transitions.length === 0
  )
  const facts = {
    state: order.state,
    isHeld: order.holdAt !== null,
    hasSubmitted: rows.some(({ status }) => status === "SUBMITTED"),
    hasLiveDepositBuild: rows.some(
      ({ action, status }) =>
        DEPOSIT_ACTIONS.includes(action) && status === "BUILT"
    ),
    hasConfirmedResolve: resolve !== undefined,
  }
  // A deploy that landed without its `Escrow` yet: the confirmation records it; no chain to read.
  const isUnrecordedDeploy = rows.some(
    ({ action, status }) => action === "DEPLOY" && status === "CONFIRMED"
  )
  const escrow = order.escrow
  let step: SettlementStep = nextSettlementStep({ ...facts, chain: null })
  const needsChain = !["wait", "wait_builds", "move"].includes(step)
  if (needsChain && !escrow && isUnrecordedDeploy) return "waiting"
  if (needsChain && escrow) {
    const ownDispute = rows.some(
      (row) =>
        isPlatformRow(row, "DISPUTE") &&
        (row.status === "SUBMITTED" || row.status === "CONFIRMED")
    )
    try {
      const chain = await readChain(
        escrow.contractId,
        // Before custody no party's dispute can win (it lands before the deposit that gave it).
        async (isDisputed) =>
          isDisputed &&
          order.state !== "CREATED" &&
          !ownDispute &&
          !(await isDisputeJudgedLate(orderId))
      )
      step = nextSettlementStep({ ...facts, chain })
      if (step === "resolve" || step === "dispute") {
        const settling = { ...order, escrow }
        await sendPlatformStep(
          settling,
          intent,
          step === "dispute"
            ? { action: "DISPUTE" }
            : { action: "RESOLVE_DISPUTE", balance: chain.balance },
          { requestId, now },
          log
        )
        return "waiting"
      }
    } catch (error) {
      const known = isEscrowServiceError(error) ? error : null
      if (!known && !(error instanceof ApiError)) throw error
      log.warn("settlement.step_failed", {
        orderId,
        step,
        kind: known?.kind,
        code: known ? known.code : (error as ApiError).code,
        twTraceId: known?.traceId,
        ...(known ? {} : describeError(error)),
      })
      return "waiting"
    }
  }

  switch (step) {
    case "move": {
      if (!resolve) return "waiting"
      const outcome = await applyStepEffect(resolve.id, { requestId })
      return outcome === "applied" ? "settled" : "waiting"
    }
    case "cancel_without_return":
      return moveWithoutReturn(order, intent, requestId, log)
    case "party_dispute_wins": {
      await reconcileOrder(orderId, { requestId })
      const after = await db.order.findUniqueOrThrow({
        where: { id: orderId },
        select: { state: true, settlementIntent: true },
      })
      return after.settlementIntent === null && after.state === "IN_DISPUTE"
        ? "settled"
        : "waiting"
    }
    case "unexpected_balance":
    case "resolved_elsewhere":
      log.warn("settlement.stopped", { orderId, step })
      await raiseIntegrityAlert(
        orderId,
        "MONEY_MISMATCH",
        {
          txHash: null,
          contractId: escrow?.contractId,
          reason: step.toUpperCase(),
        },
        { hold: false, requestId }
      )
      return "waiting"
    default:
      return "waiting"
  }
}

/** FR-005, FR-007: in `CREATED`, nothing to return (or below 0.01): the intent's move, no step. */
async function moveWithoutReturn(
  order: SettlingOrder,
  intent: SettlementIntent,
  requestId: string,
  log: Logger
): Promise<SettlementOutcome> {
  try {
    await moveOrder({
      orderId: order.id,
      action: intent,
      actor: intentActor(intent, order),
      requestId,
    })
    return "settled"
  } catch (error) {
    if (!(error instanceof ApiError)) throw error
    log.warn("settlement.not_moved", { orderId: order.id, code: error.code })
    return "waiting"
  }
}
