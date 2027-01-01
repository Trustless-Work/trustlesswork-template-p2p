import "server-only"

import type { DepositCheck } from "@/domain/deposit-verification"
import { escrowMismatches } from "@/domain/escrow-config"
import {
  isPayoutAction,
  movementsOf,
  type PayoutAction,
} from "@/domain/money-movements"
import type { OrderRole, OrderState } from "@/domain/order"
import {
  checkTransition,
  isFinalState,
  type OrderAction,
  type OrderActor,
  roleIn,
} from "@/domain/order-state-machine"
import { isReleaseFinal } from "@/domain/outside-action"
import {
  type EscrowTransaction,
  type Order,
  Prisma,
} from "@/generated/prisma/client"
import type { EscrowAction, EscrowTxStatus } from "@/generated/prisma/enums"
import { toDecimalAmount } from "@/helpers/decimal.helper"
import { ApiError } from "@/lib/api/api-error"
import type { AuthSession } from "@/lib/auth/session"
import { db } from "@/lib/db"
import { actorRoleOf } from "@/lib/db/actor-role"
import { clientEnv } from "@/lib/env"
import { createLogger, describeError, type Logger } from "@/lib/logger"
import { serverEnv } from "@/lib/env/server"
import type { HorizonEffect } from "@/lib/schemas/horizon.schema"
import { findTransaction, readTransactionEffects } from "@/lib/stellar-network"
import {
  inspectSignedXdr,
  readBuiltXdr,
  resolveFate,
  type TransactionFate,
} from "@/lib/stellar-transaction"
import { trustlessWork } from "@/lib/trustless-work/client"
import { isEscrowServiceError } from "@/lib/trustless-work/errors"
import { isStellarContractAddress } from "@/types"

import { placeAgainstCustody } from "./custody"
import { recheckDeposit } from "./deposit-verification"
import { raiseIntegrityAlert } from "./integrity"
import { expectedEscrowConfig } from "./escrow-config"
import { moveOrder, onHoldError, transitionError } from "./order-transitions"

/** The order action that each on-chain action a party submits serves (F-04, F-05). */
const ORDER_ACTION_OF: Partial<Record<EscrowAction, OrderAction>> = {
  DEPLOY: "DEPOSIT_VERIFIED",
  FUND: "DEPOSIT_VERIFIED",
  MARK_PAID: "PAYMENT_NOTICE",
  APPROVE_AND_RELEASE: "SELLER_CONFIRMATION",
}
const OPEN: EscrowTxStatus[] = ["BUILT", "SUBMITTED"]
/** Trustless Work answered 429: nothing was relayed, the same signed XDR may go again. */
const RATE_LIMITED = "TOO_MANY_REQUESTS"
const RESEND_AFTER_SECONDS = 5

export interface TransactionStatus {
  readonly id: string
  readonly action: EscrowAction
  readonly status: EscrowTxStatus
  readonly txHash: string
  readonly errorCode: string | null
  /** Changes only after confirmation. */
  readonly orderState: OrderState
  /** The deposit checks (#50), on a confirmed fund; null otherwise. */
  readonly check: DepositCheck | null
}

export type SubmitResult =
  /** Relayed, or its fate is being found by hash: keep confirming. */
  | { readonly outcome: "accepted"; readonly transaction: TransactionStatus }
  | {
      readonly outcome: "rate_limited"
      readonly transaction: TransactionStatus
      readonly retryAfterSeconds: number
    }

export interface NewBuild {
  readonly action: EscrowAction
  readonly unsignedXdr: string
  readonly signer: {
    /** `platform` only for a server-signed build (#71): no person asked for it. */
    readonly role: OrderRole | "platform"
    readonly userId: string | null
    readonly address: string
  }
  /** Predicted at deploy, known at fund. */
  readonly contractId?: string | null
  readonly escrowId?: string | null
}

interface BuildOptions {
  readonly requestId: string
  /** Re-checks state and step under the lock of the order, with its client. Throws to refuse. */
  readonly assertAllowed: (
    order: Order,
    tx: Prisma.TransactionClient
  ) => void | Promise<void>
  /**
   * Whether a live build of the same action and signer still serves: one that does not is left to
   * the network and a new one is stored. Default: any live build serves.
   */
  readonly serves?: (live: EscrowTransaction) => boolean
}

interface ConfirmOptions {
  readonly requestId: string
}

function notFound(): ApiError {
  return new ApiError(404, "ORDER_NOT_FOUND", "This order does not exist")
}

function conflict(code: string, message: string): ApiError {
  return new ApiError(409, code, message)
}

function isFinal(status: EscrowTxStatus): boolean {
  return !OPEN.includes(status)
}

function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002"
  )
}

export async function toStatus(
  transaction: EscrowTransaction,
  check: DepositCheck | null = null
): Promise<TransactionStatus> {
  const { state } = await db.order.findUniqueOrThrow({
    where: { id: transaction.orderId },
    select: { state: true },
  })
  return {
    id: transaction.id,
    action: transaction.action,
    status: transaction.status,
    txHash: transaction.txHash,
    errorCode: transaction.errorCode,
    orderState: state,
    check,
  }
}

function dataOf(
  transaction: EscrowTransaction,
  fate: Exclude<TransactionFate, { fate: "pending" }>
): Prisma.EscrowTransactionUpdateManyMutationInput {
  const now = new Date()
  const final = { unsignedXdr: null }
  switch (fate.fate) {
    case "landed":
      return {
        ...final,
        status: "CONFIRMED",
        confirmedAt: now,
        ledgerSeq: fate.ledger,
        // Sent outside the app (G-14): its ledger is when it was sent.
        submittedAt: transaction.submittedAt ?? fate.closedAt,
      }
    case "failed":
      return {
        ...final,
        status: "FAILED",
        failedAt: now,
        ledgerSeq: fate.ledger,
      }
    case "expired":
      return { ...final, status: "EXPIRED" }
  }
}

/**
 * A payout whose effects do not match the order (research §3). The network has spoken, so the
 * transaction is confirmed, but no row is written: a wrong row would stay for good. Alert only, no
 * hold; the same transaction read again alerts once.
 */
async function reportMoneyMismatch(
  fields: { orderId: string; txHash: string; reason: string },
  requestId: string
): Promise<void> {
  const { orderId, txHash, reason } = fields
  await raiseIntegrityAlert(
    orderId,
    "MONEY_MISMATCH",
    { txHash, reason },
    { hold: false, requestId }
  )
}

/**
 * The money rows of a landed payout, from its Horizon effects (FR-015). Null when the effects
 * cannot be read yet: the transaction stays as it is and is tried again. A mismatch is reported
 * and gives no row.
 */
async function payoutRowsOf(
  transaction: Pick<EscrowTransaction, "orderId" | "txHash">,
  action: PayoutAction,
  ledger: number,
  log: Logger,
  requestId: string
): Promise<Prisma.MoneyMovementCreateManyInput[] | null> {
  const { orderId, txHash } = transaction
  let effects: HorizonEffect[]
  try {
    effects = await readTransactionEffects(txHash)
  } catch (error) {
    log.warn("escrow_tx.effects_unreadable", {
      txHash,
      ...describeError(error),
    })
    return null
  }

  const order = await db.order.findUniqueOrThrow({
    where: { id: orderId },
    include: { escrow: true },
  })
  const { escrow } = order
  if (!escrow) {
    await reportMoneyMismatch(
      { orderId, txHash, reason: "NO_ESCROW" },
      requestId
    )
    return []
  }
  const result = movementsOf(effects, {
    action,
    asset: { code: order.assetCode, issuer: order.assetIssuer },
    buyerAddress: order.buyerAddress,
    sellerAddress: order.sellerAddress,
    platformAddress: serverEnv.escrow.platformAddresses?.platform ?? null,
    fees: {
      protocolFeePercent: order.protocolFeePercent.toFixed(),
      platformFeePercent: order.platformFeePercent.toFixed(),
    },
    orderAmount: toDecimalAmount(order.assetAmount),
  })
  if ("mismatch" in result) {
    await reportMoneyMismatch(
      { orderId, txHash, reason: result.mismatch },
      requestId
    )
    return []
  }

  const occurredAt = effects[0]?.created_at ?? new Date()
  return result.movements.map(({ kind, amount, toAddress }) => ({
    orderId,
    escrowId: escrow.id,
    kind,
    amount,
    assetCode: order.assetCode,
    assetIssuer: order.assetIssuer,
    fromAddress: escrow.contractId,
    toAddress,
    txHash,
    ledgerSeq: BigInt(ledger),
    occurredAt,
  }))
}

/**
 * Resolves an open transaction by its hash (research §2, data-model "Escrow transaction states").
 * Reads the network without holding any lock. When the network cannot be read, nothing changes.
 */
async function settle(
  transaction: EscrowTransaction,
  log: Logger,
  requestId: string
): Promise<EscrowTransaction> {
  if (isFinal(transaction.status)) return transaction

  let fate: TransactionFate
  try {
    const since = transaction.submittedAt ?? transaction.builtAt
    const sighting = await findTransaction(transaction.txHash, since)
    fate = resolveFate(sighting, { expiresAt: transaction.expiresAt, since })
  } catch (error) {
    log.warn("escrow_tx.lookup_failed", {
      txHash: transaction.txHash,
      ...describeError(error),
    })
    return transaction
  }
  if (fate.fate === "pending") return transaction

  // Money out of the escrow is read before anything is written (FR-016). DEPLOY and FUND never
  // read effects: a Horizon outage cannot stop a deposit (FR-029).
  let movements: Prisma.MoneyMovementCreateManyInput[] = []
  if (fate.fate === "landed" && isPayoutAction(transaction.action)) {
    const rows = await payoutRowsOf(
      transaction,
      transaction.action,
      fate.ledger,
      log,
      requestId
    )
    if (rows === null) return transaction
    movements = rows
  }

  // Conditional: two confirmations at once end it once, and record its money once.
  await db.$transaction(async (tx) => {
    const { count } = await tx.escrowTransaction.updateMany({
      where: { id: transaction.id, status: { in: OPEN } },
      data: dataOf(transaction, fate),
    })
    if (count === 1 && movements.length > 0) {
      await tx.moneyMovement.createMany({
        data: movements,
        skipDuplicates: true,
      })
    }
  })
  const settled = await db.escrowTransaction.findUniqueOrThrow({
    where: { id: transaction.id },
  })
  log.info("escrow_tx.settled", {
    txHash: settled.txHash,
    action: settled.action,
    status: settled.status,
  })
  return settled
}

/**
 * The confirmed steps whose effect is an order move, and that move (#59 T046, F-05). Applied in
 * ledger order (FR-036) by `reconcileOrder`; the page's confirm applies one directly only when no
 * earlier step of the order waits.
 */
const STEP_MOVE_OF: Partial<Record<EscrowAction, OrderAction>> = {
  DISPUTE: "PARTY_DISPUTE",
  MARK_PAID: "PAYMENT_NOTICE",
  APPROVE_AND_RELEASE: "SELLER_CONFIRMATION",
}
const STEP_ACTIONS = Object.keys(STEP_MOVE_OF) as EscrowAction[]
/**
 * The steps whose effect also applies to a transaction the app built. Adopted outside steps
 * (`requestedById` null) always apply. Each own step has its proof: the dispute and the notice by
 * their hash, their builds checked to be exactly that call (`isNoticeBuild` for the notice); the
 * release by `releaseMoney` (its money rows and the escrow released by the seller).
 */
const OWN_STEP_EFFECTS: readonly EscrowAction[] = [
  "DISPUTE",
  "MARK_PAID",
  "APPROVE_AND_RELEASE",
]

interface ConfirmStepOptions extends ConfirmOptions {
  /** The caller applies the step effects itself, in ledger order (`reconcileOrder`, FR-036). */
  readonly deferSteps?: boolean
}

/**
 * Settles a transaction from the network and applies its effect. No session: the caller checked
 * who may ask (the confirm route, F-13 webhooks and reconciliation, F-06's timeout). Idempotent.
 */
export async function confirmEscrowTransaction(
  txId: string,
  { requestId, deferSteps = false }: ConfirmStepOptions
): Promise<TransactionStatus> {
  const log = createLogger({ requestId, action: "escrow_tx.confirm" })
  const found = await db.escrowTransaction.findUnique({ where: { id: txId } })
  if (!found) throw notFound()

  let transaction = await settle(found, log, requestId)
  // The effect of a CONFIRMED transaction, on every call until it holds, so it is idempotent:
  // the deploy records the `Escrow` (#49), the fund verifies the deposit and moves the order (#50).
  if (
    transaction.status === "CONFIRMED" &&
    transaction.action === "DEPLOY" &&
    transaction.escrowId === null
  ) {
    transaction = await recordEscrow(transaction, log)
  }
  const check =
    transaction.status === "CONFIRMED" && transaction.action === "FUND"
      ? await recheckDeposit(transaction.orderId, { requestId })
      : null
  if (
    !deferSteps &&
    transaction.status === "CONFIRMED" &&
    STEP_ACTIONS.includes(transaction.action) &&
    !(await waitsForEarlierStep(transaction))
  ) {
    await applyStepEffect(transaction.id, { requestId })
  }
  // F-06: a settlement's resolve. The intent's lock lets no party step between (FR-011), so it waits
  // for no earlier step; its effect reads the chain (1 call), so the scheduler's settlement applies it.
  if (
    !deferSteps &&
    transaction.status === "CONFIRMED" &&
    transaction.action === "RESOLVE_DISPUTE" &&
    transaction.signerRole === "PLATFORM"
  ) {
    await applyStepEffect(transaction.id, { requestId })
  }
  // Read after the effect: the order state it may have changed.
  return toStatus(transaction, check)
}

/**
 * FR-036 for a confirmation outside `reconcileOrder`: a confirmed step of the order that landed
 * before this one, or in the same ledger, and whose effect is not applied yet goes first. Both stay
 * pending; `reconcileOrder` applies them in ledger order.
 */
async function waitsForEarlierStep(
  transaction: EscrowTransaction
): Promise<boolean> {
  if (transaction.ledgerSeq === null) return false
  const earlier = await db.escrowTransaction.findFirst({
    where: {
      orderId: transaction.orderId,
      id: { not: transaction.id },
      status: "CONFIRMED",
      action: { in: STEP_ACTIONS },
      ledgerSeq: { lte: transaction.ledgerSeq },
      transitions: { none: {} },
    },
    select: { id: true },
  })
  return earlier !== null
}

/** What applying a confirmed step's effect came to (FR-036, FR-037). */
export type StepOutcome =
  /** Its `OrderTransition` exists, from this call or an earlier one; for a repeated notice, the first's. */
  | "applied"
  /** The order is held: applied after the lift (OD-B20). */
  | "held"
  /** A read has not shown what it needs yet (Horizon effects, the chain), or the order just changed. */
  | "waiting"
  /** The order's rule refuses it now: state, time or signer. */
  | "refused"

function partyOf(
  { signerRole }: EscrowTransaction,
  order: Pick<Order, "buyerId" | "sellerId">
): OrderActor | null {
  if (signerRole === "BUYER") return { role: "buyer", userId: order.buyerId }
  if (signerRole === "SELLER") return { role: "seller", userId: order.sellerId }
  return null
}

/**
 * The effect of a confirmed step, sent by the app or adopted from the chain: its order move with the
 * transaction as proof, at the time it was sent (FR-031). A party's dispute → `PARTY_DISPUTE`; the
 * buyer's notice → `PAYMENT_NOTICE`, proven by its own landed transaction (no state read); the
 * seller's release → `SELLER_CONFIRMATION` only once proven (`releaseMoney`). Idempotent through the
 * proof. Changes nothing when it is not applied; it never alerts: `reconcileOrder` decides what a
 * refusal means in ledger order.
 */
export async function applyStepEffect(
  txId: string,
  { requestId }: ConfirmOptions
): Promise<StepOutcome> {
  const log = createLogger({ requestId, action: "escrow_tx.effect" })
  const transaction = await db.escrowTransaction.findUniqueOrThrow({
    where: { id: txId },
  })
  if (transaction.signerRole === "PLATFORM") {
    return applyPlatformEffect(transaction, log, requestId)
  }
  const action = STEP_MOVE_OF[transaction.action]
  if (transaction.status !== "CONFIRMED" || !action) {
    throw new Error(`${transaction.action} has no confirmed step to apply`)
  }
  const { orderId, txHash } = transaction
  const isAdopted = transaction.requestedById === null
  if (!isAdopted && !OWN_STEP_EFFECTS.includes(transaction.action)) {
    log.warn("escrow_tx.effect_not_built", { orderId, txHash })
    return "waiting"
  }
  const applied = await db.orderTransition.findFirst({
    where: { orderId, escrowTransactionId: transaction.id },
    select: { id: true },
  })
  if (applied) return "applied"
  // Another notice of this order already moved it: a second one (an older build signed anyway)
  // changes nothing and is no fault: one notice moves the order, the other raises no alert.
  if (transaction.action === "MARK_PAID") {
    const noticed = await db.orderTransition.findFirst({
      where: { orderId, reason: "PAYMENT_NOTICE" },
      select: { id: true },
    })
    if (noticed) {
      log.info("escrow_tx.notice_repeated", { orderId, txHash })
      return "applied"
    }
  }
  const order = await db.order.findUniqueOrThrow({
    where: { id: orderId },
    include: { escrow: true },
  })
  if (order.holdAt) return "held"
  // Sent before the deposit that gave custody: the order never allowed it (FR-006), whatever its
  // state now. Its place in a shared ledger may not be readable yet.
  if (transaction.ledgerSeq !== null) {
    const place = await placeAgainstCustody(orderId, {
      txHash,
      ledgerSeq: Number(transaction.ledgerSeq),
    })
    if (place === "unknown") return "waiting"
    if (place === "before") {
      log.warn("escrow_tx.effect_not_applied", {
        orderId,
        txHash,
        code: "BEFORE_CUSTODY",
      })
      return "refused"
    }
  }

  // The rule first, with no Trustless Work call: a step that cannot apply costs no Trustless Work call.
  const actor = partyOf(transaction, order)
  const rule =
    actor &&
    checkTransition(order, {
      action,
      actor,
      at: transaction.submittedAt ?? new Date(),
      hasDeclaration: false,
    })
  if (!actor || !rule || "problem" in rule) {
    log.warn("escrow_tx.effect_not_applied", {
      orderId,
      txHash,
      code: rule && "problem" in rule ? rule.problem : "ACTOR_NOT_ALLOWED",
    })
    return "refused"
  }

  let money: Prisma.MoneyMovementCreateManyInput[] = []
  if (transaction.action === "APPROVE_AND_RELEASE") {
    const proven = await releaseMoney(transaction, order, log, requestId)
    if (proven === null) return "waiting"
    money = proven
  }
  try {
    await moveOrder({
      orderId,
      action,
      actor,
      requestId,
      escrowTransactionId: transaction.id,
      money,
    })
    return "applied"
  } catch (error) {
    if (!(error instanceof ApiError)) throw error
    log.warn("escrow_tx.effect_not_applied", {
      orderId,
      txHash,
      code: error.code,
    })
    if (error.code === "ORDER_ON_HOLD") return "held"
    return error.code === "ORDER_CHANGED" ? "waiting" : "refused"
  }
}

/** Who started the settlement (`OrderMove.actor`): the party who cancelled, or the platform. */
export function intentActor(
  intent: NonNullable<Order["settlementIntent"]>,
  order: Pick<Order, "buyerId" | "sellerId">
): OrderActor {
  switch (intent) {
    case "BUYER_CANCELLATION":
      return { role: "buyer", userId: order.buyerId }
    case "SELLER_CANCELLATION":
      return { role: "seller", userId: order.sellerId }
    default:
      return { role: "platform" }
  }
}

/** A move refused by `moveOrder`, as a step outcome; anything else is thrown again. */
function outcomeOfRefusal(
  error: unknown,
  transaction: Pick<EscrowTransaction, "orderId" | "txHash">,
  log: Logger
): StepOutcome {
  if (!(error instanceof ApiError)) throw error
  log.warn("escrow_tx.effect_not_applied", {
    orderId: transaction.orderId,
    txHash: transaction.txHash,
    code: error.code,
  })
  if (error.code === "ORDER_ON_HOLD") return "held"
  return error.code === "ORDER_CHANGED" ? "waiting" : "refused"
}

/**
 * F-06, the effect of a confirmed platform row (the server signed it, `platformSubmit`):
 * - the platform wallet's `DISPUTE` under a settlement intent, or on a closed order: no move and no
 *   `Dispute` row (FR-019, OD-T04); in `PAYMENT_MARKED` without an intent: `CONFIRMATION_TIMEOUT`
 *   with one `Dispute` row opened by the platform, in the same database transaction (FR-026);
 * - the settlement resolver's `RESOLVE_DISPUTE`, proven by its hash: its money rows from its own
 *   Horizon effects, then, once the chain reads the escrow resolved (FR-018), the intent's move; on
 *   an order already final, the rows only.
 * A platform row of another signer, or of another action, is refused. Idempotent: a second call
 * finds the transition, and the money rows are unique.
 */
async function applyPlatformEffect(
  transaction: EscrowTransaction,
  log: Logger,
  requestId: string
): Promise<StepOutcome> {
  const { id, orderId, txHash, action, signerAddress } = transaction
  if (transaction.status !== "CONFIRMED") {
    throw new Error(`${action} has no confirmed step to apply`)
  }
  const wallets = serverEnv.escrow.platformAddresses
  const signer =
    action === "DISPUTE"
      ? wallets?.platform
      : action === "RESOLVE_DISPUTE"
        ? wallets?.settlementResolver
        : undefined
  if (!signer || signer !== signerAddress) {
    log.warn("escrow_tx.effect_not_applied", {
      orderId,
      txHash,
      code: "NOT_PLATFORM_STEP",
    })
    return "refused"
  }
  const applied = await db.orderTransition.findFirst({
    where: { orderId, escrowTransactionId: id },
    select: { id: true },
  })
  if (applied) return "applied"
  const order = await db.order.findUniqueOrThrow({
    where: { id: orderId },
    include: { escrow: true },
  })

  if (action === "DISPUTE") {
    const isConfirmationTimeout =
      order.state === "PAYMENT_MARKED" && order.settlementIntent === null
    // A cancellation's dispute (or a late return's) is only a step towards the resolve.
    if (!isConfirmationTimeout) return "applied"
    if (order.holdAt) return "held"
    try {
      await moveOrder({
        orderId,
        action: "CONFIRMATION_TIMEOUT",
        actor: { role: "platform" },
        requestId,
        escrowTransactionId: id,
        opensDispute: true,
      })
      return "applied"
    } catch (error) {
      return outcomeOfRefusal(error, transaction, log)
    }
  }

  const isFinal = isFinalState(order.state)
  if (!isFinal && order.holdAt) return "held"
  const money = await resolveMoney(transaction, order, !isFinal, log, requestId)
  if (money === null) return "waiting"
  const intent = order.settlementIntent
  if (isFinal || intent === null) {
    if (money.length > 0) {
      await db.moneyMovement.createMany({ data: money, skipDuplicates: true })
    }
    if (isFinal) return "applied"
    log.warn("escrow_tx.effect_not_applied", {
      orderId,
      txHash,
      code: "NO_SETTLEMENT_INTENT",
    })
    return "refused"
  }
  try {
    await moveOrder({
      orderId,
      action: intent,
      actor: intentActor(intent, order),
      requestId,
      escrowTransactionId: id,
      money,
    })
    return "applied"
  } catch (error) {
    return outcomeOfRefusal(error, transaction, log)
  }
}

/**
 * A resolve's money rows (recorded when it settled, else read now from Horizon; none when they
 * mismatch, with the `MONEY_MISMATCH` alert) and, before a move, the escrow read resolved on the
 * chain. Null while either is not readable yet: nothing moves on an unverified resolve.
 */
async function resolveMoney(
  transaction: EscrowTransaction,
  order: Order & { escrow: { contractId: string } | null },
  needsChain: boolean,
  log: Logger,
  requestId: string
): Promise<Prisma.MoneyMovementCreateManyInput[] | null> {
  const recorded = await db.moneyMovement.findFirst({
    where: { orderId: order.id, txHash: transaction.txHash },
    select: { id: true },
  })
  let money: Prisma.MoneyMovementCreateManyInput[] = []
  if (!recorded) {
    const rows = await payoutRowsOf(
      transaction,
      "RESOLVE_DISPUTE",
      Number(transaction.ledgerSeq ?? 0),
      log,
      requestId
    )
    if (rows === null) return null
    money = rows
  }
  if (!needsChain) return money
  const contractId = order.escrow?.contractId
  if (!contractId || !isStellarContractAddress(contractId)) return null
  try {
    const onChain = await trustlessWork().readOnChainEscrow(contractId)
    if (onChain.dispute.resolved) return money
    log.info("escrow_tx.resolve_not_final", {
      orderId: order.id,
      txHash: transaction.txHash,
    })
  } catch (error) {
    log.warn("escrow_tx.resolve_unread", {
      orderId: order.id,
      txHash: transaction.txHash,
      ...describeError(error),
    })
  }
  return null
}

/**
 * A release moves the order only once it is proven (FR-014, FR-015, FR-037): its money rows
 * (recorded when it settled, else read now from Horizon; none when they mismatch, with the
 * `MONEY_MISMATCH` alert), then the escrow released with the seller's approval. Null while either
 * is not readable yet: nothing moves on an unverified release.
 */
async function releaseMoney(
  transaction: EscrowTransaction,
  order: Order & { escrow: { contractId: string } | null },
  log: Logger,
  requestId: string
): Promise<Prisma.MoneyMovementCreateManyInput[] | null> {
  const recorded = await db.moneyMovement.findFirst({
    where: { orderId: order.id, txHash: transaction.txHash },
    select: { id: true },
  })
  let money: Prisma.MoneyMovementCreateManyInput[] = []
  if (!recorded) {
    const rows = await payoutRowsOf(
      transaction,
      "APPROVE_AND_RELEASE",
      Number(transaction.ledgerSeq ?? 0),
      log,
      requestId
    )
    if (rows === null) return null
    money = rows
  }
  const contractId = order.escrow?.contractId
  if (!contractId || !isStellarContractAddress(contractId)) return null
  try {
    const onChain = await trustlessWork().readOnChainEscrow(contractId)
    if (isReleaseFinal(onChain, order.sellerAddress)) return money
    log.info("escrow_tx.release_not_final", {
      orderId: order.id,
      txHash: transaction.txHash,
    })
  } catch (error) {
    log.warn("escrow_tx.release_unread", {
      orderId: order.id,
      txHash: transaction.txHash,
      ...describeError(error),
    })
  }
  return null
}

/**
 * The money rows of a payout sent outside the app (#59 T046: an alerted release), read from its
 * Horizon effects like one of ours. False when the effects cannot be read yet: tried again. A
 * mismatch alerts (`MONEY_MISMATCH`) and writes no row.
 */
export async function recordOutsidePayout(
  payout: {
    readonly orderId: string
    readonly txHash: string
    readonly action: PayoutAction
    readonly ledger: number
  },
  { requestId }: ConfirmOptions
): Promise<boolean> {
  const log = createLogger({ requestId, action: "escrow_tx.outside_payout" })
  const rows = await payoutRowsOf(
    payout,
    payout.action,
    payout.ledger,
    log,
    requestId
  )
  if (rows === null) return false
  if (rows.length > 0) {
    await db.moneyMovement.createMany({ data: rows, skipDuplicates: true })
  }
  return true
}

/**
 * The deploy landed: reads the predicted contract on-chain and records the `Escrow` (only its
 * reference) when it is the configuration of the order. Otherwise nothing is recorded: a read
 * that fails is tried again at the next confirmation; a contract that differs alerts the operator.
 */
async function recordEscrow(
  deploy: EscrowTransaction,
  log: Logger
): Promise<EscrowTransaction> {
  const { contractId, orderId, txHash } = deploy
  const order = await db.order.findUniqueOrThrow({ where: { id: orderId } })
  let mismatches: string[]
  try {
    const expected = expectedEscrowConfig(order)
    if (!isStellarContractAddress(contractId) || !expected) {
      log.error("escrow.not_recorded", { orderId, txHash, contractId })
      return deploy
    }
    const deployed = await trustlessWork().readOnChainEscrow(contractId)
    mismatches =
      deployed.contractId === contractId
        ? escrowMismatches(expected, deployed)
        : ["contractId"]
  } catch (error) {
    log.warn("escrow.read_failed", {
      orderId,
      txHash,
      contractId,
      ...describeError(error),
    })
    return deploy
  }
  if (mismatches.length > 0) {
    log.error("escrow.config_mismatch", {
      alert: true,
      orderId,
      txHash,
      contractId,
      fields: mismatches,
    })
    return deploy
  }

  try {
    await db.$transaction(async (tx) => {
      const escrow = await tx.escrow.create({
        data: {
          orderId,
          contractId,
          network: clientEnv.stellar.network,
          deployTxHash: txHash,
        },
      })
      await tx.escrowTransaction.update({
        where: { id: deploy.id },
        data: { escrowId: escrow.id },
      })
    })
    log.info("escrow.recorded", { orderId, txHash, contractId })
  } catch (error) {
    // Another confirmation recorded it first; the unique keys keep one escrow per order.
    if (!isUniqueViolation(error)) throw error
    const escrow = await db.escrow.findUnique({ where: { orderId } })
    if (escrow?.contractId === contractId) {
      await db.escrowTransaction.updateMany({
        where: { id: deploy.id, escrowId: null },
        data: { escrowId: escrow.id },
      })
    } else {
      log.error("escrow.other_recorded", { alert: true, orderId, contractId })
    }
  }
  return db.escrowTransaction.findUniqueOrThrow({ where: { id: deploy.id } })
}

/** The transaction of this order, for one of its parties. The same 404 for anything else. */
export async function findOwnTransaction(
  { userId }: AuthSession,
  orderId: string,
  txId: string
): Promise<EscrowTransaction & { order: Order }> {
  const transaction = await db.escrowTransaction.findFirst({
    where: { id: txId, orderId },
    include: { order: true },
  })
  if (!transaction || !roleIn(transaction.order, userId)) throw notFound()
  return transaction
}

/**
 * Stores what Trustless Work built (research §2 "One open build"). Open builds of the order are
 * resolved by the network first, without a lock; then, under the lock of the order row, a live
 * build of the same action that still `serves` is returned again and the new one is discarded.
 */
export async function storeBuilt(
  orderId: string,
  build: NewBuild,
  { requestId, assertAllowed, serves = () => true }: BuildOptions
): Promise<{
  readonly transaction: EscrowTransaction
  readonly isNew: boolean
}> {
  const log = createLogger({ requestId, action: "escrow_tx.build" })
  const read = readBuiltXdr(build.unsignedXdr)
  if (!read || read.source !== build.signer.address) {
    throw new Error("Trustless Work built a transaction for another signer")
  }

  const open = await db.escrowTransaction.findMany({
    where: { orderId, status: "BUILT" },
  })
  for (const { id } of open) {
    await confirmEscrowTransaction(id, { requestId })
  }

  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1 FROM "Order" WHERE "id" = ${orderId}::uuid FOR UPDATE`
    const order = await tx.order.findUnique({ where: { id: orderId } })
    if (!order) throw notFound()
    // Read under the lock: a hold being set waits for this build, or this build for the hold.
    if (order.holdAt) throw onHoldError()
    await assertAllowed(order, tx)

    const inFlight = await tx.escrowTransaction.findFirst({
      where: { orderId, status: "SUBMITTED" },
    })
    if (inFlight) {
      throw conflict(
        "TRANSACTION_IN_FLIGHT",
        "A transaction of this order is being confirmed"
      )
    }
    const live = (
      await tx.escrowTransaction.findMany({
        where: {
          orderId,
          status: "BUILT",
          action: build.action,
          // Both parties can build the same action later (F-07): never hand one the other's.
          signerAddress: build.signer.address,
        },
        orderBy: { builtAt: "desc" },
      })
    ).find(serves)
    if (live) return { transaction: live, isNew: false }

    const transaction = await tx.escrowTransaction.create({
      data: {
        orderId,
        action: build.action,
        signerRole: actorRoleOf(build.signer.role),
        signerAddress: build.signer.address,
        requestedById: build.signer.userId,
        txHash: read.txHash,
        unsignedXdr: build.unsignedXdr,
        contractId: build.contractId ?? null,
        escrowId: build.escrowId ?? null,
        requestId,
        expiresAt: read.expiresAt,
      },
    })
    log.info("escrow_tx.built", {
      txHash: transaction.txHash,
      action: transaction.action,
    })
    return { transaction, isNew: true }
  })
}

/** BUILT → SUBMITTED, or a resend after a 429. True for the one request that may send. */
async function claim(
  tx: Prisma.TransactionClient,
  transaction: EscrowTransaction,
  now: Date
): Promise<boolean> {
  const where: Prisma.EscrowTransactionWhereInput =
    transaction.status === "BUILT"
      ? { id: transaction.id, status: "BUILT" }
      : {
          id: transaction.id,
          status: "SUBMITTED",
          errorCode: RATE_LIMITED,
          submittedAt: transaction.submittedAt,
        }
  const { count } = await tx.escrowTransaction.updateMany({
    where,
    data: { status: "SUBMITTED", submittedAt: now, errorCode: null },
  })
  return count === 1
}

function assertCanSubmit(
  transaction: EscrowTransaction & { order: Order },
  session: AuthSession,
  now: Date
): void {
  const role = roleIn(transaction.order, session.userId)
  if (
    !role ||
    actorRoleOf(role) !== transaction.signerRole ||
    session.walletAddress !== transaction.signerAddress
  ) {
    throw new ApiError(403, "ACTOR_NOT_ALLOWED", "This person cannot do this")
  }
  // A transaction built before the hold is not sent after it (FR-023).
  if (transaction.order.holdAt) throw onHoldError()

  const action = ORDER_ACTION_OF[transaction.action]
  if (!action) throw new Error(`${transaction.action} cannot be submitted yet`)
  const result = checkTransition(transaction.order, {
    action,
    actor: { role, userId: session.userId },
    at: now,
    hasDeclaration: false,
  })
  if ("problem" in result) throw transitionError(result.problem)

  if (transaction.status === "EXPIRED") {
    throw conflict("TRANSACTION_EXPIRED", "This approval expired")
  }
  const isResend =
    transaction.status === "SUBMITTED" && transaction.errorCode === RATE_LIMITED
  if (transaction.status !== "BUILT" && !isResend) {
    throw conflict("ALREADY_SUBMITTED", "This transaction was already sent")
  }
}

/**
 * Checks the signed XDR, marks the transaction SUBMITTED **before** sending (write-ahead), and
 * relays it. The answer of the send never moves the order: only a confirmation does.
 */
export async function submitEscrowTransaction(
  session: AuthSession,
  orderId: string,
  txId: string,
  signedXdr: string,
  { requestId }: ConfirmOptions
): Promise<SubmitResult> {
  const log = createLogger({ requestId, action: "escrow_tx.submit" })
  const now = new Date()
  const found = await findOwnTransaction(session, orderId, txId)

  // Hash and signer never change: the XDR is checked once, outside the lock.
  const inspected = inspectSignedXdr(signedXdr, found, now)
  if ("problem" in inspected) {
    log.warn("escrow_tx.xdr_refused", {
      txHash: found.txHash,
      problem: inspected.problem,
    })
    if (inspected.problem === "EXPIRED") {
      throw conflict("TRANSACTION_EXPIRED", "This approval expired")
    }
    throw conflict(
      "XDR_MISMATCH",
      "The signed transaction is not the one prepared for this order"
    )
  }

  return claimAndSend(
    { orderId, txId, signedXdr, now },
    (transaction) => assertCanSubmit(transaction, session, now),
    { requestId },
    log
  )
}

interface SignedSend {
  readonly orderId: string
  readonly txId: string
  /** Already checked against the build: hash, source, signature and expiry. */
  readonly signedXdr: string
  /** The time of sending: what counts against a deadline (FR-031). */
  readonly now: Date
}

/**
 * The write-ahead claim and the send (FR-032), the one way a signed transaction leaves: under the
 * lock of the order, `assertAllowed` checks it again and the row turns SUBMITTED before anything
 * is sent; then Trustless Work relays it. Only the network ends it. Used by the parties' submit
 * and, in #71, by the platform signer.
 */
export async function claimAndSend(
  { orderId, txId, signedXdr, now }: SignedSend,
  assertAllowed: (transaction: EscrowTransaction & { order: Order }) => void,
  { requestId }: ConfirmOptions,
  log: Logger
): Promise<SubmitResult> {
  // Under the lock of the order: a cancellation (F-06) cannot slip between the checks and the
  // claim. Committed before sending; no network call inside.
  let claimed: {
    wait: { seconds: number; transaction: EscrowTransaction } | null
    txHash: string
  }
  try {
    claimed = await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM "Order" WHERE "id" = ${orderId}::uuid FOR UPDATE`
      const transaction = await tx.escrowTransaction.findFirst({
        where: { id: txId, orderId },
        include: { order: true },
      })
      if (!transaction) throw notFound()
      assertAllowed(transaction)

      if (transaction.status === "SUBMITTED") {
        const elapsed =
          now.getTime() - (transaction.submittedAt?.getTime() ?? 0)
        const remaining = Math.ceil(RESEND_AFTER_SECONDS - elapsed / 1000)
        if (remaining > 0) {
          return {
            wait: { seconds: remaining, transaction },
            txHash: transaction.txHash,
          }
        }
      }
      if (!(await claim(tx, transaction, now))) {
        throw conflict("ALREADY_SUBMITTED", "This transaction was already sent")
      }
      return { wait: null, txHash: transaction.txHash }
    })
  } catch (error) {
    // The partial index allows one SUBMITTED per order.
    if (isUniqueViolation(error)) {
      throw conflict(
        "TRANSACTION_IN_FLIGHT",
        "A transaction of this order is being confirmed"
      )
    }
    throw error
  }
  const { wait, txHash } = claimed
  if (wait) {
    return {
      outcome: "rate_limited",
      transaction: await toStatus(wait.transaction),
      retryAfterSeconds: wait.seconds,
    }
  }
  log.info("escrow_tx.submitted", { txHash })

  try {
    const sent = await trustlessWork().sendTransaction(signedXdr)
    await db.escrowTransaction.updateMany({
      where: { id: txId, status: "SUBMITTED" },
      data: { ledgerSeq: sent.ledger },
    })
    log.info("escrow_tx.relayed", { txHash, result: sent.result })
  } catch (error) {
    return afterFailedSend(txId, error, { requestId }, log)
  }
  return {
    outcome: "accepted",
    transaction: await toStatus(
      await db.escrowTransaction.findUniqueOrThrow({ where: { id: txId } })
    ),
  }
}

/** Research §2 "Answers of send-transaction": the hash is looked up; only the network ends it. */
async function afterFailedSend(
  txId: string,
  error: unknown,
  { requestId }: ConfirmOptions,
  log: Logger
): Promise<SubmitResult> {
  const known = isEscrowServiceError(error) ? error : null
  log.warn("escrow_tx.send_failed", {
    kind: known?.kind,
    code: known?.code,
    twTraceId: known?.traceId,
    ...(known ? {} : describeError(error)),
  })

  if (known?.kind === "rate_limited") {
    await db.escrowTransaction.updateMany({
      where: { id: txId, status: "SUBMITTED" },
      data: { errorCode: RATE_LIMITED, twTraceId: known.traceId },
    })
    const transaction = await db.escrowTransaction.findUniqueOrThrow({
      where: { id: txId },
    })
    return {
      outcome: "rate_limited",
      transaction: await toStatus(transaction),
      retryAfterSeconds: known.retryAfterSeconds ?? RESEND_AFTER_SECONDS,
    }
  }

  // A refusal ends nothing: the signer holds an envelope that can still become valid until maxTime.
  // The code stays for the screen, also when the network ends the transaction.
  await db.escrowTransaction.updateMany({
    where: { id: txId, status: "SUBMITTED" },
    data: {
      errorCode: known ? (known.code ?? known.kind) : null,
      twTraceId: known?.traceId ?? null,
    },
  })
  return {
    outcome: "accepted",
    transaction: await confirmEscrowTransaction(txId, { requestId }),
  }
}
