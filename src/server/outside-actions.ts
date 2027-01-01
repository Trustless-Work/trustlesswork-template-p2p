import "server-only"

import { actionsOf, type ChainAction } from "@/domain/escrow-events"
import { isPayoutAction } from "@/domain/money-movements"
import {
  classifyOutsideAction,
  F13_VERIFIED_STEPS,
  holds,
  isOrderedStep,
  type OutsideAction,
  type OutsideEffect,
  type SignerRole,
  signerRoleOf,
  type VerifiedStep,
} from "@/domain/outside-action"
import type {
  ActorRole,
  EscrowAction,
  EscrowTxStatus,
} from "@/generated/prisma/enums"
import { db } from "@/lib/db"
import { serverEnv } from "@/lib/env/server"
import { describeError, type Logger } from "@/lib/logger"
import {
  readLandedInvocation,
  readTransactionSource,
} from "@/lib/stellar-network"
import { trustlessWork } from "@/lib/trustless-work/client"
import type { EscrowEvent } from "@/lib/trustless-work/schemas"
import type { StellarContractAddress } from "@/types"

import {
  applyStepEffect,
  recordOutsidePayout,
  type StepOutcome,
} from "./escrow-transactions"
import { placeAgainstCustody } from "./custody"
import {
  adoptTransaction,
  raiseIntegrityAlert,
  verifyOutsideStep,
} from "./integrity"

/** Why step 3 did not finish: a read has not shown something yet. Never an alert. */
export type OutsidePending =
  /** A party's step whose chain verifier does not show it yet. */
  | "OUTSIDE_ACTION_NOT_VERIFIED"
  /** An alerted payout whose Horizon effects are not readable yet: its money rows wait. */
  | "OUTSIDE_PAYOUT_UNREAD"
  /** An event with no signer in its payload whose transaction Horizon has not shown yet. */
  | "SIGNER_UNREAD"
  /** A confirmed step whose effect waits for a read (its Horizon effects, the chain) (FR-037). */
  | "STEP_EFFECT_PENDING"
  /** Steps that share a ledger, whose order in it the network has not shown yet. */
  | "LEDGER_ORDER_UNREAD"
  /** A party's step that waits for the deposit check to give the order custody (FR-006). */
  | "CUSTODY_PENDING"

/** One of the order's transactions (built by the app or adopted before), as step 3 sees it. */
export interface OwnTransaction {
  readonly id: string
  readonly status: EscrowTxStatus
  readonly txHash: string
  readonly ledgerSeq: bigint | null
  readonly action: EscrowAction
  readonly signerRole: ActorRole
  /** Its effect is an order move (`MOVE_EFFECTS`). */
  readonly isMove: boolean
  /** An `OrderTransition` carries it. */
  readonly isApplied: boolean
}

export interface OutsideContext {
  readonly order: OutsideAction["order"] & { readonly id: string }
  readonly escrow: { readonly id: string }
  readonly contractId: StellarContractAddress
  /** The order's own transactions by hash: never judged as outside actions. */
  readonly own: ReadonlyMap<string, OwnTransaction>
  /** A flood cut the events read: a step it did not show may explain a refusal. */
  readonly isCut: boolean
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

/** The order as it stands now: an earlier step of this run may have moved it. */
function currentOrder(orderId: string): Promise<OutsideContext["order"]> {
  return db.order.findUniqueOrThrow({
    where: { id: orderId },
    select: {
      id: true,
      state: true,
      buyerId: true,
      sellerId: true,
      settlementIntent: true,
      settlementIntentAt: true,
      depositDeadlineAt: true,
      paymentDeadlineAt: true,
      confirmationDeadlineAt: true,
      buyerAddress: true,
      sellerAddress: true,
    },
  })
}

/** Where a step stands after its turn: "waiting" holds every later party step back (FR-036). */
type Turn = "done" | "waiting"

/** A party's step the order never allows: what the alert needs. */
interface RefusedStep {
  readonly txHash: string
  readonly ledgerSeq: number
  readonly effect: OutsideEffect
  readonly signerRole: SignerRole
  readonly eventKind?: string
}

/**
 * Tells the operator once (OD-B19 decides the hold: a seller's release moved money the order
 * cannot express) and records the money a refused payout moved, as for any alerted payout.
 */
async function refuse(
  step: RefusedStep,
  reason: "STEP_NOT_APPLICABLE" | "BEFORE_CUSTODY",
  ctx: OutsideContext,
  pending: Set<OutsidePending>
): Promise<void> {
  const { txHash, ledgerSeq, effect, signerRole, eventKind } = step
  const orderId = ctx.order.id
  await raiseIntegrityAlert(
    orderId,
    "OUTSIDE_ACTION_NOT_ALLOWED",
    {
      txHash,
      contractId: ctx.contractId,
      signerRole,
      reason,
      ...(eventKind && { eventKind }),
    },
    { hold: holds(effect, signerRole), requestId: ctx.requestId }
  )
  if (isPayoutAction(effect) && !(await hasMoneyRows(orderId, txHash))) {
    const recorded = await recordOutsidePayout(
      { orderId, txHash, action: effect, ledger: ledgerSeq },
      { requestId: ctx.requestId }
    )
    if (!recorded) pending.add("OUTSIDE_PAYOUT_UNREAD")
  }
}

/**
 * A step's effect as `applyStepEffect` gave it. A refusal with every earlier step applied can never
 * become applicable: alerted once, and it holds nothing back. With a cut events read, an unread
 * step may explain it: no alert. Before custody it waits for the deposit.
 */
async function afterEffect(
  outcome: StepOutcome,
  step: RefusedStep,
  ctx: OutsideContext,
  pending: Set<OutsidePending>
): Promise<Turn> {
  switch (outcome) {
    case "applied":
      return "done"
    case "held":
      return "waiting"
    case "waiting":
      pending.add("STEP_EFFECT_PENDING")
      return "waiting"
    case "refused":
      // Before custody, step 4 (the deposit) may still move the order: tried again, no alert.
      if ((await currentOrder(ctx.order.id)).state === "CREATED") {
        pending.add("CUSTODY_PENDING")
        return "waiting"
      }
      if (!ctx.isCut) await refuse(step, "STEP_NOT_APPLICABLE", ctx, pending)
      return "done"
  }
}

/** One of the order's own steps: landed and confirmed by hash, its effect applied in its turn. */
async function applyOwn(
  transaction: OwnTransaction,
  isWaiting: boolean,
  ctx: OutsideContext,
  pending: Set<OutsidePending>
): Promise<Turn> {
  // Landed (the events show it) but not settled by its hash yet: steps 1-2 report it.
  if (transaction.status !== "CONFIRMED" || isWaiting) return "waiting"
  const outcome = await applyStepEffect(transaction.id, {
    requestId: ctx.requestId,
  })
  const { txHash, ledgerSeq, action, signerRole } = transaction
  return afterEffect(
    outcome,
    {
      txHash,
      ledgerSeq: Number(ledgerSeq ?? 0),
      // A move step's action is its outside effect, by the same name.
      effect: action as OutsideEffect,
      signerRole: signerRole.toLowerCase() as SignerRole,
    },
    ctx,
    pending
  )
}

/** One transaction the app did not send: skip, adopt and apply, or alert (research.md §7). */
async function judge(
  action: ChainAction,
  isWaiting: boolean,
  ctx: OutsideContext,
  pending: Set<OutsidePending>
): Promise<Turn> {
  const { escrow, contractId, requestId, log } = ctx
  // Anyone may deposit: a flood of deposits reads no signer and writes nothing here (FR-031).
  if (action.effect === "DEPOSIT" || action.effect === "TTL_EXTENSION") {
    return "done"
  }

  let signerAddress: string
  try {
    signerAddress = await signerOf(action)
  } catch (error) {
    log.warn("reconcile.signer_unread", {
      orderId: ctx.order.id,
      txHash: action.txHash,
      ...describeError(error),
    })
    pending.add("SIGNER_UNREAD")
    // Only an event of no known kind lacks a signer in its payload: it is never a party's step.
    return action.effect === null ? "done" : "waiting"
  }
  const order = await currentOrder(ctx.order.id)
  const wallets = serverEnv.escrow.platformAddresses
  const signerRole = signerRoleOf(signerAddress, order, wallets)
  if (signerRole === "stranger") {
    log.info("reconcile.foreign_actor", {
      orderId: order.id,
      kinds: action.kinds,
      txHash: action.txHash,
    })
    return "done"
  }

  if (action.effect === null) {
    // A kind not seen on testnet, signed by a role: the operator looks, nothing is held.
    await raiseIntegrityAlert(
      order.id,
      "OUTSIDE_ACTION_UNVERIFIED",
      { ...factsOf(action, contractId), signerRole, reason: "UNKNOWN_KIND" },
      { hold: false, requestId }
    )
    return "done"
  }
  const isPartyStep = isOrderedStep(action.effect, signerRole)
  // FR-036: judged against the state an earlier step that still waits would change. Not yet.
  if (isWaiting && isPartyStep) return "waiting"
  if (isPartyStep) {
    // Custody is a step of the ledger order too (FR-006): only a party's step waits for it, never
    // a stranger's; once the order cannot reach custody (cancelled, expired) the rule judges it.
    const place = await placeAgainstCustody(order.id, action)
    if (place === "unknown") {
      pending.add("LEDGER_ORDER_UNREAD")
      return "waiting"
    }
    if (place === "no_custody" && order.state === "CREATED") {
      pending.add("CUSTODY_PENDING")
      return "waiting"
    }
    if (place === "before") {
      const { txHash, ledgerSeq, effect } = action
      const { eventKind } = factsOf(action, contractId)
      await refuse(
        { txHash, ledgerSeq, effect, signerRole, eventKind },
        "BEFORE_CUSTODY",
        ctx,
        pending
      )
      return "done"
    }
  }

  const verdict = classifyOutsideAction({
    effect: action.effect,
    signerAddress,
    order,
    wallets,
    at: action.closedAt,
    verifiers: F13_VERIFIED_STEPS,
  })
  if ("skip" in verdict) return "done"

  if ("accept" in verdict) {
    // An accepted step is one of F13_VERIFIED_STEPS, named as its effect.
    const step = action.effect as VerifiedStep
    const verification = await verifyOutsideStep(
      step,
      {
        txHash: action.txHash,
        signerRole,
        escrow: { ...order, contractId },
      },
      log
    )
    if (verification === "not_yet") {
      log.info("reconcile.step_not_verified", {
        orderId: order.id,
        step,
        txHash: action.txHash,
      })
      pending.add("OUTSIDE_ACTION_NOT_VERIFIED")
      return "waiting"
    }
    if (verification === "refused") {
      // Not the step its event names (another status, milestone or signer): OD-B19 decides the hold.
      await raiseIntegrityAlert(
        order.id,
        "OUTSIDE_ACTION_NOT_ALLOWED",
        { ...factsOf(action, contractId), signerRole, reason: "CALL_MISMATCH" },
        { hold: holds(action.effect, signerRole), requestId }
      )
      return "done"
    }
    if (signerRole !== "buyer" && signerRole !== "seller") return "done"
    const adopted = await adoptTransaction({
      orderId: order.id,
      escrowId: escrow.id,
      contractId,
      action: step,
      signer: { role: signerRole, address: signerAddress },
      txHash: action.txHash,
      ledgerSeq: BigInt(action.ledgerSeq),
      closedAt: action.closedAt,
      requestId,
    })
    const outcome = await applyStepEffect(adopted.id, { requestId })
    return afterEffect(
      outcome,
      {
        txHash: action.txHash,
        ledgerSeq: action.ledgerSeq,
        effect: action.effect,
        signerRole,
      },
      ctx,
      pending
    )
  }

  // The release or resolve alerted before from the escrow's state: its rows, no second hold.
  const isExplained =
    SETTLING_EFFECTS.includes(action.effect) && (await isStateAlerted(order.id))
  if (!isExplained) {
    await raiseIntegrityAlert(
      order.id,
      verdict.alert,
      { ...factsOf(action, contractId), signerRole },
      { hold: verdict.hold, requestId }
    )
  }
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
  return "done"
}

/** One step of the order, own or outside, at its place on the ledger. */
type Step =
  | {
      readonly kind: "own"
      readonly txHash: string
      readonly ledgerSeq: number
      readonly transaction: OwnTransaction
    }
  | {
      readonly kind: "outside"
      readonly txHash: string
      readonly ledgerSeq: number
      readonly action: ChainAction
    }

/** The effects that are a party's or the arbiter's step, whose order inside a ledger matters. */
const ORDERED_EFFECTS: readonly OutsideEffect[] = [
  "MARK_PAID",
  "DISPUTE",
  "APPROVE_AND_RELEASE",
  "RESOLVE_DISPUTE",
]

const isOrdered = (step: Step): boolean =>
  step.kind === "own" ||
  (step.action.effect !== null && ORDERED_EFFECTS.includes(step.action.effect))

/**
 * Every step to take: the outside actions read, the order's own steps whose effect is pending
 * (read or not: a cut or lagging read never hides one), and the order's own steps the events show
 * landed while their hash is not settled yet (they wait).
 */
function stepsOf(
  actions: readonly ChainAction[],
  own: ReadonlyMap<string, OwnTransaction>
): Step[] {
  const isPending = (transaction: OwnTransaction) =>
    transaction.isMove &&
    !transaction.isApplied &&
    transaction.status !== "FAILED" &&
    transaction.status !== "EXPIRED"
  const steps: Step[] = []
  const read = new Set<string>()
  for (const action of actions) {
    const { txHash, ledgerSeq } = action
    const transaction = own.get(txHash)
    if (!transaction) {
      steps.push({ kind: "outside", txHash, ledgerSeq, action })
      continue
    }
    read.add(txHash)
    if (isPending(transaction)) {
      steps.push({ kind: "own", txHash, ledgerSeq, transaction })
    }
  }
  for (const transaction of own.values()) {
    const { txHash, ledgerSeq, status } = transaction
    if (status !== "CONFIRMED" || read.has(txHash) || !isPending(transaction)) {
      continue
    }
    steps.push({
      kind: "own",
      txHash,
      // Confirmed by hash always records its ledger; without one it goes last.
      ledgerSeq:
        ledgerSeq === null ? Number.MAX_SAFE_INTEGER : Number(ledgerSeq),
      transaction,
    })
  }
  return steps.sort((a, b) => a.ledgerSeq - b.ledgerSeq)
}

/**
 * Ledger order inside one ledger (FR-036): the network's application order, read only when two
 * party steps share a ledger (RPC `applicationOrder`, else Horizon's TOID). Neither the events nor
 * our clocks know it. A ledger whose order cannot be read yet is marked: its party steps wait.
 */
async function withinLedgers(
  steps: Step[],
  log: Logger
): Promise<{ steps: Step[]; unread: Set<Step> }> {
  const unread = new Set<Step>()
  const result: Step[] = []
  for (let start = 0; start < steps.length;) {
    let end = start
    while (
      end < steps.length &&
      steps[end].ledgerSeq === steps[start].ledgerSeq
    ) {
      end += 1
    }
    const group = steps.slice(start, end)
    const ordered = group.filter(isOrdered)
    if (ordered.length > 1) {
      try {
        const position = new Map<Step, number>()
        for (const step of ordered) {
          const landed = await readLandedInvocation(step.txHash)
          position.set(step, landed.applicationOrder)
        }
        ordered.sort((a, b) => (position.get(a) ?? 0) - (position.get(b) ?? 0))
      } catch (error) {
        log.warn("reconcile.ledger_order_unread", {
          ledgerSeq: steps[start].ledgerSeq,
          ...describeError(error),
        })
        for (const step of ordered) unread.add(step)
      }
      // The other steps of the ledger keep their place after the party steps.
      result.push(...ordered, ...group.filter((step) => !isOrdered(step)))
    } else {
      result.push(...group)
    }
    start = end
  }
  return { steps: result, unread }
}

/**
 * Step 3 of `reconcileOrder` (#59 T046, F-05 FR-036): every step of the order (its own confirmed
 * steps whose effect is pending, and the transactions it did not send, the events of one together)
 * taken in ledger order. Once a party step waits (a read, a verifier, a hold), every later party
 * step waits with it, unjudged: no alert and no hold for what an earlier step would explain. A
 * step that can never apply is alerted once and holds nothing back. Returns what is not readable
 * yet, and the effects among the events read.
 */
export async function applySteps(
  events: readonly EscrowEvent[],
  ctx: OutsideContext
): Promise<{ pending: Set<OutsidePending>; effects: Set<OutsideEffect> }> {
  const pending = new Set<OutsidePending>()
  const actions = actionsOf(events)
  const { steps, unread } = await withinLedgers(
    stepsOf(actions, ctx.own),
    ctx.log
  )
  let isWaiting = false
  for (const step of steps) {
    let turn: Turn
    if (unread.has(step)) {
      pending.add("LEDGER_ORDER_UNREAD")
      turn = "waiting"
    } else if (step.kind === "own") {
      turn = await applyOwn(step.transaction, isWaiting, ctx, pending)
    } else {
      turn = await judge(step.action, isWaiting, ctx, pending)
    }
    if (turn === "waiting") isWaiting = true
  }
  const effects = new Set<OutsideEffect>()
  for (const { effect } of actions) if (effect !== null) effects.add(effect)
  return { pending, effects }
}

/** The release and the resolve: the escrow's one payout (single-release), shown by its flags. */
const SETTLING_EFFECTS: readonly OutsideEffect[] = [
  "APPROVE_AND_RELEASE",
  "RESOLVE_DISPUTE",
]
/** What an alert judged from the escrow's state, with no transaction, says. */
const RELEASED_UNREAD = "RELEASED_UNREAD"
const RESOLVED_UNREAD = "RESOLVED_UNREAD"
const DISPUTED_UNREAD = "DISPUTED_UNREAD"

/** Alerts of this order for `kinds` read in events, or for `reasons` judged from the state. */
async function hasAlertFor(
  orderId: string,
  kinds: readonly string[],
  reasons: readonly string[]
): Promise<boolean> {
  const alert = await db.auditLog.findFirst({
    where: {
      action: "INTEGRITY_ALERT",
      entityType: "Order",
      entityId: orderId,
      OR: [
        ...kinds.map((kind) => ({
          metadata: { path: ["eventKind"], string_contains: kind },
        })),
        ...reasons.map((reason) => ({
          metadata: { path: ["reason"], equals: reason },
        })),
      ],
    },
    select: { id: true },
  })
  return alert !== null
}

/** The payout is known already: its money rows, or an alert for it (read, or judged from state). */
async function isPayoutKnown(orderId: string): Promise<boolean> {
  const row = await db.moneyMovement.findFirst({
    where: { orderId, kind: { in: ["PAYOUT_TO_BUYER", "RETURN_TO_SELLER"] } },
    select: { id: true },
  })
  return (
    row !== null ||
    (await hasAlertFor(
      orderId,
      ["tw_release", "tw_disp_resolve"],
      [RELEASED_UNREAD, RESOLVED_UNREAD]
    ))
  )
}

/** A payout already alerted from the escrow's state: its transaction, read later, holds nothing again. */
function isStateAlerted(orderId: string): Promise<boolean> {
  return hasAlertFor(orderId, [], [RELEASED_UNREAD, RESOLVED_UNREAD])
}

async function alertFromState(
  ctx: OutsideContext,
  effect: OutsideEffect,
  signerAddress: string,
  reason: string
): Promise<void> {
  const { order, contractId, requestId, log } = ctx
  const wallets = serverEnv.escrow.platformAddresses
  const verdict = classifyOutsideAction({
    effect,
    signerAddress,
    order,
    wallets,
    at: new Date(),
    verifiers: new Set(),
  })
  if (!("alert" in verdict)) return
  log.warn("reconcile.state_unread", { orderId: order.id, reason })
  await raiseIntegrityAlert(
    order.id,
    verdict.alert,
    {
      txHash: null,
      contractId,
      signerRole: signerRoleOf(signerAddress, order, wallets),
      reason,
    },
    { hold: verdict.hold, requestId }
  )
}

/**
 * FR-031: when a flood cut the events read, the escrow's own flags (one read) still show what the
 * unread middle hid. Each flag nothing read, owned or recorded explains is alerted with no
 * transaction:
 * - released → the release signer's release (`RELEASED_UNREAD`); resolved → the resolver's
 *   (`RESOLVED_UNREAD`). Holds as `OD-B19` says; money rows need the transaction (step 5 reports
 *   them missing on a final order).
 * - disputed → `DISPUTED_UNREAD`, never a hold: the signer cannot be named, so nothing is adopted.
 * `known`: the effects of the events read and of the order's own transactions (landed or on the way).
 */
export async function checkUnreadState(
  ctx: OutsideContext,
  known: ReadonlySet<string>
): Promise<void> {
  const { order, contractId } = ctx
  const onChain = await trustlessWork().readOnChainEscrow(contractId)
  const isSettled = onChain.released || onChain.dispute.resolved
  if (
    isSettled &&
    !SETTLING_EFFECTS.some((effect) => known.has(effect)) &&
    !(await isPayoutKnown(order.id))
  ) {
    if (onChain.released) {
      const [releaseSigner = ""] = onChain.roles.releaseSigners
      await alertFromState(
        ctx,
        "APPROVE_AND_RELEASE",
        releaseSigner,
        RELEASED_UNREAD
      )
    } else {
      const [resolver = ""] = onChain.roles.disputeResolvers
      await alertFromState(ctx, "RESOLVE_DISPUTE", resolver, RESOLVED_UNREAD)
    }
  }
  if (
    onChain.dispute.isDisputed &&
    !known.has("DISPUTE") &&
    !(await hasAlertFor(order.id, ["tw_dispute"], []))
  ) {
    ctx.log.warn("reconcile.state_unread", {
      orderId: order.id,
      reason: DISPUTED_UNREAD,
    })
    await raiseIntegrityAlert(
      order.id,
      "OUTSIDE_ACTION_UNVERIFIED",
      { txHash: null, contractId, reason: DISPUTED_UNREAD },
      { hold: false, requestId: ctx.requestId }
    )
  }
}
