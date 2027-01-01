import "server-only"

import { mayStillGiveCustody } from "@/domain/cancellation-rules"
import { MILESTONE_STATUS_PAID } from "@/domain/escrow-config"
import { ORDER_STATES } from "@/domain/order"
import {
  checkTransition,
  deadlineOf,
  isFinalState,
  type OrderActor,
} from "@/domain/order-state-machine"
import { disputeReason } from "@/domain/settlement"
import type {
  Escrow,
  EscrowTransaction,
  Order,
  Prisma,
} from "@/generated/prisma/client"
import type { SettlementIntent } from "@/generated/prisma/enums"
import { ApiError } from "@/lib/api/api-error"
import { db } from "@/lib/db"
import { serverEnv } from "@/lib/env/server"
import { createLogger, describeError, type Logger } from "@/lib/logger"
import { readInvocation } from "@/lib/stellar-transaction"
import { trustlessWork } from "@/lib/trustless-work/client"
import { isEscrowServiceError } from "@/lib/trustless-work/errors"
import { isStellarContractAddress, type StellarContractAddress } from "@/types"

import { confirmEscrowTransaction, storeBuilt } from "./escrow-transactions"
import { transitionError } from "./order-transitions"
import { confirmOpenSteps } from "./payment-notice"
import {
  type ExpectedCall,
  hasSettlementKeys,
  orderDispute,
  platformSubmit,
} from "./platform-signer"
import { advanceSettlement, type SettlementOutcome } from "./settlement"
import { acceptSettlement, hasOpenNotice } from "./settlement-intent"

const OPEN_STATES = ORDER_STATES.filter((state) => !isFinalState(state))
const PLATFORM: OrderActor = { role: "platform" }

/**
 * The due orders, in four branches that never overlap, so each reads one index (`@@index([state,
 * <deadline>])`) and their counts add up: an accepted settlement not finished, or no settlement and
 * past the deadline of the state (`checkTransition` counts the deadline itself as past).
 */
function dueBranches(now: Date): Prisma.OrderWhereInput[] {
  return [
    { state: { in: OPEN_STATES }, settlementIntent: { not: null } },
    {
      state: "CREATED",
      settlementIntent: null,
      depositDeadlineAt: { lte: now },
    },
    {
      state: "IN_CUSTODY",
      settlementIntent: null,
      paymentDeadlineAt: { lte: now },
    },
    {
      state: "PAYMENT_MARKED",
      settlementIntent: null,
      confirmationDeadlineAt: { lte: now },
    },
  ]
}

/**
 * F-06, the scheduler's limits queue (`TickOperations.dueLimits`, FR-021): not held, not final, and
 * an intent set or past the deadline of the state (`CREATED` without an escrow included), by id
 * after `after`, wrapping around. Without the platform keys only those with no escrow (nothing to
 * sign, the offer's amount comes back); `needKeys` counts the others.
 */
export async function dueLimits(
  now: Date,
  {
    take,
    after,
    hasKeys,
  }: {
    readonly take: number
    readonly after?: string
    readonly hasKeys: boolean
  }
): Promise<{ due: string[]; needKeys: number }> {
  const branches = dueBranches(now)
  const startable: Prisma.OrderWhereInput = hasKeys
    ? { holdAt: null }
    : { holdAt: null, escrow: { is: null } }
  const page = async (where: Prisma.OrderWhereInput, count: number) => {
    if (count <= 0) return []
    const pages = await Promise.all(
      branches.map((branch) =>
        db.order.findMany({
          where: { AND: [branch, startable, where] },
          select: { id: true },
          orderBy: { id: "asc" },
          take: count,
        })
      )
    )
    return pages
      .flat()
      .map(({ id }) => id)
      .sort()
      .slice(0, count)
  }
  const next = await page(after ? { id: { gt: after } } : {}, take)
  const wrapped = after
    ? await page({ id: { lte: after } }, take - next.length)
    : []
  let needKeys = 0
  if (!hasKeys) {
    const counts = await Promise.all(
      branches.map((branch) =>
        db.order.count({
          where: { AND: [branch, { holdAt: null, escrow: { isNot: null } }] },
        })
      )
    )
    needKeys = counts.reduce((sum, count) => sum + count, 0)
  }
  return { due: [...next, ...wrapped], needKeys }
}

/**
 * What one visit came to (the scheduler's `LimitOutcome`): `decided` when a timeout was accepted or
 * the confirmation timeout's dispute was sent, else the settlement's outcome.
 */
export type LimitStep = SettlementOutcome | "decided"

interface LimitOptions {
  readonly requestId: string
  readonly now: Date
}

type LimitOrder = Order & { readonly escrow: Escrow | null }

function loadOrder(orderId: string): Promise<LimitOrder | null> {
  return db.order.findUnique({
    where: { id: orderId },
    include: { escrow: true },
  })
}

/** Still the same limit: the state it was judged in, no hold, no settlement. */
function isStill(
  order: LimitOrder | null,
  state: Order["state"]
): order is LimitOrder {
  return (
    order !== null &&
    order.state === state &&
    order.holdAt === null &&
    order.settlementIntent === null
  )
}

/**
 * #78 (plan "advanceLimit", FR-021–FR-028): one step of a due order, at most 5 Trustless Work calls.
 * With an accepted settlement, its next step (#77). Otherwise, past the deadline of its state, a
 * step sent in time is settled first and wins (FR-031): only then the timeout, as the platform.
 * Without the platform keys only an order with no escrow starts (FR-029).
 */
export async function advanceLimit(
  orderId: string,
  { requestId, now }: LimitOptions
): Promise<LimitStep> {
  const log = createLogger({ requestId, action: "limits.advance" })
  const order = await loadOrder(orderId)
  if (!order || order.holdAt || isFinalState(order.state)) return "waiting"
  if (order.settlementIntent !== null) {
    return advanceSettlement(orderId, { requestId, now })
  }
  const deadline = deadlineOf(order)
  if (!deadline || now.getTime() < deadline.getTime()) return "waiting"
  if (order.escrow && !hasSettlementKeys()) return "waiting"

  switch (order.state) {
    case "CREATED":
      return depositTimeout(order, { requestId, now }, log)
    case "IN_CUSTODY":
      return paymentTimeout(order, { requestId, now }, log)
    case "PAYMENT_MARKED":
      return confirmationTimeout(order, { requestId, now }, log)
    default:
      return "waiting"
  }
}

/** The timeout's intent, under the order's lock; a refusal (a step in flight, a hold) waits. */
async function acceptTimeout(
  orderId: string,
  action: SettlementIntent,
  { requestId, now }: LimitOptions,
  log: Logger
): Promise<boolean> {
  try {
    await acceptSettlement(orderId, action, PLATFORM, { requestId, now })
    log.info("limits.timeout", { orderId, action })
    return true
  } catch (error) {
    if (!(error instanceof ApiError)) throw error
    log.info("limits.not_yet", { orderId, action, code: error.code })
    return false
  }
}

/**
 * T032 (FR-022, FR-031): every sent deploy and fund is settled by hash first, and a confirmed fund
 * not moved yet is checked again: a fund sent before the deadline moves the order to `IN_CUSTODY`
 * by its send time, however late it is confirmed. One still sent, or whose checks may still pass,
 * waits. A failed one does not. Then `DEPOSIT_TIMEOUT`; with no escrow it ends at once (0 calls),
 * and the offer gets its amount back (#75's path).
 */
async function depositTimeout(
  order: LimitOrder,
  options: LimitOptions,
  log: Logger
): Promise<LimitStep> {
  const { requestId } = options
  const open = await db.escrowTransaction.findMany({
    where: {
      orderId: order.id,
      OR: [
        { action: { in: ["DEPLOY", "FUND"] }, status: "SUBMITTED" },
        { action: "FUND", status: "CONFIRMED", transitions: { none: {} } },
      ],
    },
    select: { id: true },
    orderBy: { builtAt: "asc" },
  })
  const statuses = []
  for (const { id } of open) {
    statuses.push(await confirmEscrowTransaction(id, { requestId }))
  }
  if (!isStill(await loadOrder(order.id), "CREATED")) return "waiting"
  for (const status of statuses) {
    // One still sent is refused by `acceptSettlement` (in flight): it waits there.
    if (status.action !== "FUND" || status.status !== "CONFIRMED") continue
    const fund = await db.escrowTransaction.findUniqueOrThrow({
      where: { id: status.id },
      select: { submittedAt: true, transitions: { select: { id: true } } },
    })
    // Only one sent before the deadline can give custody (the move checks its send time).
    const isInTime =
      fund.submittedAt !== null &&
      fund.submittedAt.getTime() < order.depositDeadlineAt.getTime()
    const isUnmoved = fund.transitions.length === 0
    if (isUnmoved && isInTime && mayStillGiveCustody(status.check)) {
      return "waiting"
    }
  }

  if (!(await acceptTimeout(order.id, "DEPOSIT_TIMEOUT", options, log))) {
    return "waiting"
  }
  if (order.escrow) return "decided"
  // Nothing on the chain to return: the settlement's move, with no call (a live build waits).
  const outcome = await advanceSettlement(order.id, options)
  return outcome === "settled" ? "settled" : "decided"
}

/**
 * T033 (FR-023, FR-025, FR-028): the buyer's notices are settled by hash first; one sent before the
 * deadline moves the order, later ones are refused for good (`hasOpenNotice`). A notice sent from a
 * wallet has no row until reconciliation adopts it and judges it by its ledger time: while the
 * escrow reads `payment_marked` and no notice of this order was judged, the timeout waits. Then
 * `PAYMENT_TIMEOUT`, which the settlement returns to the seller (#77).
 */
async function paymentTimeout(
  order: LimitOrder,
  options: LimitOptions,
  log: Logger
): Promise<LimitStep> {
  const { requestId, now } = options
  await confirmOpenSteps(order.id, "MARK_PAID", { requestId })
  const current = await loadOrder(order.id)
  if (!isStill(current, "IN_CUSTODY")) return "waiting"
  if (await hasOpenNotice(db, current, now)) return "waiting"
  if (current.escrow && (await isWalletNoticeUnjudged(current, log))) {
    return "waiting"
  }
  return (await acceptTimeout(order.id, "PAYMENT_TIMEOUT", options, log))
    ? "decided"
    : "waiting"
}

function contractOf(escrow: Escrow): StellarContractAddress {
  if (!isStellarContractAddress(escrow.contractId)) {
    throw new Error("A recorded escrow has no contract address")
  }
  return escrow.contractId
}

/**
 * Whether the escrow's milestone reads `payment_marked` (1 call) with no notice of this order judged
 * yet: no confirmed notice row (the app's or adopted) and no alert on a `tw_ms_change` (refused
 * before custody, late, or not the notice). Unreadable counts as not judged.
 */
async function isWalletNoticeUnjudged(
  order: LimitOrder,
  log: Logger
): Promise<boolean> {
  if (!order.escrow) return false
  let status: string | undefined
  try {
    const onChain = await trustlessWork().readOnChainEscrow(
      contractOf(order.escrow)
    )
    status = onChain.milestones[0]?.status
  } catch (error) {
    log.warn("limits.chain_unread", {
      orderId: order.id,
      ...describeError(error),
    })
    return true
  }
  if (status !== MILESTONE_STATUS_PAID) return false
  const [notice, alert] = await Promise.all([
    db.escrowTransaction.findFirst({
      where: { orderId: order.id, action: "MARK_PAID", status: "CONFIRMED" },
      select: { id: true },
    }),
    db.auditLog.findFirst({
      where: {
        action: "INTEGRITY_ALERT",
        entityType: "Order",
        entityId: order.id,
        metadata: { path: ["eventKind"], string_contains: "tw_ms_change" },
      },
      select: { id: true },
    }),
  ])
  if (notice !== null || alert !== null) return false
  log.info("limits.notice_unjudged", { orderId: order.id })
  return true
}

/**
 * T034 (FR-024, FR-026): the seller's releases are settled by hash first; one sent before the
 * deadline completes the order. Our own dispute already sent is settled by hash (its effect moves
 * the order to `IN_DISPUTE` with one `Dispute`). Then the chain (1 call): released → nothing
 * (reconciliation adopts it by its ledger time); disputed → nothing of ours (reconciliation judges
 * that dispute); otherwise the platform wallet disputes, `CONFIRMATION_TIMEOUT <orderId>` (2 calls).
 * Never a release, never a cancellation.
 */
async function confirmationTimeout(
  order: LimitOrder,
  options: LimitOptions,
  log: Logger
): Promise<LimitStep> {
  const { requestId } = options
  await confirmOpenSteps(order.id, "APPROVE_AND_RELEASE", { requestId })
  const ownOpen = await db.escrowTransaction.findMany({
    where: {
      orderId: order.id,
      action: "DISPUTE",
      signerRole: "PLATFORM",
      OR: [
        { status: "SUBMITTED" },
        { status: "CONFIRMED", transitions: { none: {} } },
      ],
    },
    select: { id: true },
  })
  for (const { id } of ownOpen) {
    await confirmEscrowTransaction(id, { requestId })
  }
  const current = await loadOrder(order.id)
  if (current?.state === "IN_DISPUTE" && ownOpen.length > 0) return "settled"
  if (!isStill(current, "PAYMENT_MARKED") || !current.escrow) return "waiting"
  if (await blocksDispute(db, current.id)) return "waiting"
  const wallets = serverEnv.escrow.platformAddresses
  if (!wallets) return "waiting"
  const escrow = current.escrow
  const contractId = contractOf(escrow)
  try {
    const onChain = await trustlessWork().readOnChainEscrow(contractId)
    if (
      onChain.released ||
      onChain.dispute.isDisputed ||
      onChain.dispute.resolved
    ) {
      log.info("limits.chain_moved", {
        orderId: order.id,
        released: onChain.released,
        disputed: onChain.dispute.isDisputed,
      })
      return "waiting"
    }
    const sent = await sendTimeoutDispute(
      { ...current, escrow },
      contractId,
      wallets.platform,
      options
    )
    log.info("limits.dispute_sent", { orderId: order.id, sent })
    return sent ? "decided" : "waiting"
  } catch (error) {
    const known = isEscrowServiceError(error) ? error : null
    if (!known && !(error instanceof ApiError)) throw error
    log.warn("limits.step_failed", {
      orderId: order.id,
      kind: known?.kind,
      code: known ? known.code : (error as ApiError).code,
      twTraceId: known?.traceId,
    })
    return "waiting"
  }
}

/**
 * What keeps the platform's dispute back, read under the order's lock where there is one: our own
 * dispute already sent or confirmed (it is sent once), or a release still sent or confirmed without
 * its move (sent in time, it wins).
 */
async function blocksDispute(
  client: Prisma.TransactionClient,
  orderId: string
): Promise<boolean> {
  const found = await client.escrowTransaction.findFirst({
    where: {
      orderId,
      OR: [
        {
          action: "DISPUTE",
          signerRole: "PLATFORM",
          status: { in: ["SUBMITTED", "CONFIRMED"] },
        },
        {
          action: "APPROVE_AND_RELEASE",
          OR: [
            { status: "SUBMITTED" },
            { status: "CONFIRMED", transitions: { none: {} } },
          ],
        },
      ],
    },
    select: { id: true },
  })
  return found !== null
}

/** The confirmation timeout's rule at `now`: still `PAYMENT_MARKED`, no settlement, not held. */
function assertTimeout(order: Order, now: Date): void {
  if (order.holdAt || order.settlementIntent !== null) {
    throw new ApiError(409, "ORDER_CHANGED", "The order changed")
  }
  const result = checkTransition(order, {
    action: "CONFIRMATION_TIMEOUT",
    actor: PLATFORM,
    at: now,
    hasDeclaration: false,
  })
  if ("problem" in result) throw transitionError(result.problem)
}

/**
 * Builds (or takes the live build that still serves, after a crash) and sends the platform wallet's
 * dispute, checked on the decoded XDR against the order before signing (FR-014). The rule is
 * checked again under the lock of the build and of the claim, so two runs send it once; a release
 * that lands meanwhile makes the contract refuse it (the row ends `FAILED`).
 */
async function sendTimeoutDispute(
  order: LimitOrder & { readonly escrow: Escrow },
  contractId: StellarContractAddress,
  signer: string,
  { requestId, now }: LimitOptions
): Promise<boolean> {
  const isExpected: ExpectedCall = orderDispute("CONFIRMATION_TIMEOUT")
  const serves = (row: EscrowTransaction) =>
    row.unsignedXdr !== null &&
    isExpected(readInvocation(row.unsignedXdr), order)
  const live = await db.escrowTransaction.findMany({
    where: {
      orderId: order.id,
      action: "DISPUTE",
      signerRole: "PLATFORM",
      signerAddress: signer,
      status: "BUILT",
      expiresAt: { gt: now },
    },
    orderBy: { builtAt: "desc" },
  })
  let row = live.find(serves)
  if (!row) {
    const built = await trustlessWork().buildDispute({
      contractId,
      signer,
      reason: disputeReason("CONFIRMATION_TIMEOUT", order.id),
    })
    const stored = await storeBuilt(
      order.id,
      {
        action: "DISPUTE",
        unsignedXdr: built.unsignedXdr,
        signer: { role: "platform", userId: null, address: signer },
        contractId,
        escrowId: order.escrow.id,
      },
      {
        requestId,
        serves,
        assertAllowed: async (locked, tx) => {
          assertTimeout(locked, now)
          if (tx && (await blocksDispute(tx, locked.id))) {
            throw new ApiError(409, "TRANSACTION_IN_FLIGHT", "A step was sent")
          }
        },
      }
    )
    row = stored.transaction
  }
  const sent = await platformSubmit(row.id, {
    requestId,
    now,
    isExpected,
    assertOrder: (locked) => assertTimeout(locked, now),
  })
  if (sent.outcome !== "sent") return false
  const { status } = sent.result.transaction
  return status === "SUBMITTED" || status === "CONFIRMED"
}
