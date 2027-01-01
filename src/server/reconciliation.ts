import "server-only"

import type { DepositCheck } from "@/domain/deposit-verification"
import { compareAmounts } from "@/domain/money"
import {
  depositRowsOf,
  isBalanced,
  type MovementKind,
  type TrailEntry,
  wholeTransactions,
} from "@/domain/money-movements"
import type {
  EscrowAction,
  EscrowTxStatus,
  OrderState,
} from "@/generated/prisma/enums"
import { db } from "@/lib/db"
import { createLogger, type Logger } from "@/lib/logger"
import { trustlessWork } from "@/lib/trustless-work/client"
import type { EscrowEvent } from "@/lib/trustless-work/schemas"
import {
  type DecimalAmount,
  isStellarContractAddress,
  type StellarContractAddress,
} from "@/types"

import { recheckDeposit } from "./deposit-verification"
import { escrowAssetContractId } from "./escrow-config"
import { confirmEscrowTransaction } from "./escrow-transactions"
import { raiseIntegrityAlert } from "./integrity"
import {
  applySteps,
  checkUnreadState,
  type OutsidePending,
  type OwnTransaction,
} from "./outside-actions"
import { MAX_ATTEMPTS } from "./webhook-inbox"

/**
 * An order escrow has fewer than 10 events and a few deposits: past these bounds the read is cut.
 * Every run reads from the first page (no stored cursor), so a cut read is never "not yet": anyone
 * can deposit, and a stranger's flood must cause no retry and no alert (FR-031). A cut events read
 * also reads the newest pages, and the escrow's own flags (escrow-integration.md §8). The event bound
 * is per direction and small: a flooded order's run stays within 30 Trustless Work calls, the
 * scheduler's tick (`TICK_TW_CALLS`).
 */
export const MAX_EVENT_PAGES = 3
export const MAX_TRAIL_PAGES = 20
/** At most this many entries left out of the money rows are logged by name. */
const MAX_LOGGED_LEFT_OUT = 20

const OPEN: EscrowTxStatus[] = ["BUILT", "SUBMITTED"]
const FINAL_STATES: readonly OrderState[] = ["COMPLETED", "CANCELLED"]

/** Why a reconciliation did not finish well: a source has not shown everything yet. */
export type PendingReason =
  /** An order transaction is not on the network yet, or the network could not be read. */
  | "TRANSACTION_PENDING"
  /** The deposit checks wait for the read-model (any pending reason but a short balance). */
  | "DEPOSIT_PENDING"
  /** A confirmed deploy whose `Escrow` is not recorded yet (read failed, settings, mismatch). */
  | "ESCROW_NOT_RECORDED"
  /** Step 3: a chain read has not shown an outside action whole yet (#59). Never an alert. */
  | OutsidePending
  /** A webhook this run would cover names a transaction none of its reads showed. */
  | "EVENT_NOT_VISIBLE"

export interface ReconcileResult {
  /** True when every read showed everything: only then is `Escrow.reconciledAt` written. */
  readonly complete: boolean
  readonly pending: readonly PendingReason[]
}

interface ReconcileOptions {
  readonly requestId: string
  readonly now?: Date
}

async function readEventPages(
  contractId: StellarContractAddress,
  order: "asc" | "desc"
): Promise<{ events: EscrowEvent[]; isComplete: boolean }> {
  const events: EscrowEvent[] = []
  let cursor: string | undefined
  for (let page = 0; page < MAX_EVENT_PAGES; page += 1) {
    const { data, hasMore, nextCursor } =
      await trustlessWork().readEscrowEvents(contractId, cursor, order)
    events.push(...data)
    if (!hasMore || !nextCursor) return { events, isComplete: true }
    cursor = nextCursor
  }
  return { events, isComplete: false }
}

/**
 * Every event, oldest first. Past the bound (a flood), the newest pages too: a later outside action
 * is never hidden behind a stranger's deposits. Only the middle of a flood stays unread.
 */
async function readAllEvents(
  contractId: StellarContractAddress
): Promise<{ events: EscrowEvent[]; isComplete: boolean }> {
  const oldest = await readEventPages(contractId, "asc")
  if (oldest.isComplete) return oldest
  const newest = await readEventPages(contractId, "desc")
  return { events: [...oldest.events, ...newest.events], isComplete: false }
}

async function readTrail(
  contractId: StellarContractAddress
): Promise<{ trail: TrailEntry[]; hasUnreadPages: boolean }> {
  const trail: TrailEntry[] = []
  let cursor: string | undefined
  for (let page = 0; page < MAX_TRAIL_PAGES; page += 1) {
    const { data, hasMore, nextCursor } =
      await trustlessWork().readEscrowDeposits(contractId, cursor)
    trail.push(...data)
    if (!hasMore || !nextCursor) return { trail, hasUnreadPages: false }
    cursor = nextCursor
  }
  return { trail, hasUnreadPages: true }
}

/**
 * Short balance is the seller's to fix, read from the chain: finished. A trail cut by its bound is
 * a flood anyone can cause, never "not yet" (FR-031): the scheduler keeps watching the open order.
 * Any other wait is lag.
 */
const NOT_LAG = ["BALANCE_SHORT", "DEPOSITS_TRUNCATED"]
function isLag(check: DepositCheck | null): boolean {
  return check?.result === "pending" && !NOT_LAG.includes(check.reason)
}

type LoadedOrder = Awaited<ReturnType<typeof loadOrder>>

/** Not settled yet, or a deploy that landed but whose `Escrow` is not recorded (its effect). */
type OrderTransaction = LoadedOrder["escrowTransactions"][number]

function isUnrecordedDeploy({ action, status, escrowId }: OrderTransaction) {
  return action === "DEPLOY" && status === "CONFIRMED" && escrowId === null
}

/**
 * Transactions whose order move is their effect, besides the fund (step 4 re-checks the deposit
 * itself). Step 3 applies a confirmed one whose move is pending in ledger order (FR-036), with no
 * page open and whatever the events' status: after a hold is lifted, a read that showed nothing, or
 * an earlier step applied (#59 T046, F-05 FR-037).
 */
const MOVE_EFFECTS: readonly EscrowAction[] = [
  "DISPUTE",
  "MARK_PAID",
  "APPROVE_AND_RELEASE",
]

/** Steps 1 and 2: not settled by hash yet, or a landed deploy whose `Escrow` is not recorded. */
function needsConfirm(transaction: OrderTransaction): boolean {
  return OPEN.includes(transaction.status) || isUnrecordedDeploy(transaction)
}

function ownOf(transaction: OrderTransaction): OwnTransaction {
  const { id, status, txHash, ledgerSeq, action, signerRole, transitions } =
    transaction
  return {
    id,
    status,
    txHash,
    ledgerSeq,
    action,
    signerRole,
    isMove: MOVE_EFFECTS.includes(action),
    isApplied: transitions.length > 0,
  }
}

function loadOrder(orderId: string) {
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
      assetCode: true,
      assetIssuer: true,
      buyerAddress: true,
      sellerAddress: true,
      escrow: { select: { id: true, contractId: true } },
      escrowTransactions: {
        select: {
          id: true,
          action: true,
          status: true,
          txHash: true,
          ledgerSeq: true,
          signerRole: true,
          escrowId: true,
          transitions: { select: { id: true }, take: 1 },
        },
        orderBy: { builtAt: "asc" },
      },
    },
  })
}

/** Step 4 after custody: the trail's `DEPOSIT` rows, order's asset contract only, whole transactions. */
async function recordDeposits(
  order: LoadedOrder,
  escrow: NonNullable<LoadedOrder["escrow"]>,
  contractId: StellarContractAddress,
  log: Logger
): Promise<{ seen: string[]; isComplete: boolean }> {
  const { trail, hasUnreadPages } = await readTrail(contractId)
  const { rows, leftOut } = depositRowsOf(
    wholeTransactions(trail, hasUnreadPages),
    escrowAssetContractId(order)
  )
  if (leftOut.length > 0) {
    log.warn("money.deposits_left_out", {
      orderId: order.id,
      count: leftOut.length,
      leftOut: leftOut.slice(0, MAX_LOGGED_LEFT_OUT),
    })
  }
  if (rows.length > 0) {
    await db.moneyMovement.createMany({
      data: rows.map(
        ({ kind, amount, fromAddress, txHash, ledgerSeq, occurredAt }) => ({
          orderId: order.id,
          escrowId: escrow.id,
          kind,
          amount,
          assetCode: order.assetCode,
          assetIssuer: order.assetIssuer,
          fromAddress,
          toAddress: escrow.contractId,
          txHash,
          ledgerSeq: BigInt(ledgerSeq),
          occurredAt,
        })
      ),
      skipDuplicates: true,
    })
  }
  return {
    seen: trail.map(({ txHash }) => txHash),
    isComplete: !hasUnreadPages,
  }
}

/**
 * Step 5 (#57 T027, FR-018): a final order whose escrow holds 0 of the order's asset: what came in
 * must equal what went out. Called only with a whole trail and nothing else pending, so a payout
 * whose rows are still being read never looks short. A mismatch alerts the operator once, without a
 * hold: the money is gone either way and nobody can act on the escrow.
 */
async function checkBalance(
  order: LoadedOrder,
  contractId: StellarContractAddress,
  requestId: string,
  log: Logger
): Promise<void> {
  const { state } = await db.order.findUniqueOrThrow({
    where: { id: order.id },
    select: { state: true },
  })
  if (!FINAL_STATES.includes(state)) return
  const rows = await db.moneyMovement.findMany({
    where: { orderId: order.id },
    select: { kind: true, amount: true },
  })
  // Nothing ever came in: nothing to balance (an order cancelled before its deposit).
  if (rows.length === 0) return
  const balance = await trustlessWork().readOnChainBalance(contractId)
  if (compareAmounts(balance, "0" as DecimalAmount) !== 0) return
  const ledger = rows.map(({ kind, amount }) => ({
    kind: kind as MovementKind,
    amount: amount.toFixed(7) as DecimalAmount,
  }))
  if (isBalanced(ledger)) return
  log.warn("money.unbalanced", { orderId: order.id })
  await raiseIntegrityAlert(
    order.id,
    "MONEY_MISMATCH",
    { txHash: null, contractId, reason: "UNBALANCED" },
    { hold: false, requestId }
  )
}

/**
 * The webhooks this run would mark covered (received before it started, not finished) whose
 * transaction none of its reads showed. A read made before an effect was visible never covers it.
 * A deposit of an order still `CREATED` is decided by the deposit checks, which read their own trail.
 */
async function unseenEvents(
  orderId: string,
  startedAt: Date,
  seen: ReadonlySet<string>,
  depositsDecided: boolean
): Promise<number> {
  const waiting = await db.webhookEvent.findMany({
    where: {
      orderId,
      status: { in: ["RECEIVED", "FAILED"] },
      // Out of attempts (`retries_exhausted`, alerted): it no longer holds its order's runs back.
      attempts: { lt: MAX_ATTEMPTS },
      receivedAt: { lte: startedAt },
      txHash: { not: null },
    },
    select: { type: true, txHash: true },
  })
  return waiting.filter(
    ({ type, txHash }) =>
      txHash !== null &&
      !seen.has(txHash) &&
      !(depositsDecided && type === "escrow.deposited")
  ).length
}

/**
 * The only routine behind a webhook and the scheduler (contracts/webhooks-api.md). It never trusts
 * the event: it reads the network and the read-model and lets the existing writers act
 * (`confirmEscrowTransaction`, `recheckDeposit` → `moveOrder`). Idempotent and safe twice at once.
 *
 * `Escrow.reconciledAt` gets the start time only when every source showed everything (#55 note):
 * a lag is "not yet", kept under observation by the scheduler, and never covers an event.
 */
export async function reconcileOrder(
  orderId: string,
  { requestId, now = new Date() }: ReconcileOptions
): Promise<ReconcileResult> {
  const startedAt = now
  const log = createLogger({ requestId, action: "reconcile.order" })
  const pending = new Set<PendingReason>()

  // Steps 1 and 2: the order's open transactions, by hash. Deploy and fund effects run inside;
  // a move waits for step 3, which takes every step in ledger order (FR-036).
  const before = await loadOrder(orderId)
  let fundCheck: DepositCheck | null | undefined
  for (const transaction of before.escrowTransactions) {
    if (!needsConfirm(transaction)) continue
    const status = await confirmEscrowTransaction(transaction.id, {
      requestId,
      deferSteps: true,
    })
    if (OPEN.includes(status.status)) pending.add("TRANSACTION_PENDING")
    if (status.action === "FUND" && status.status === "CONFIRMED") {
      fundCheck = status.check
    }
  }

  const order = await loadOrder(orderId)
  const { escrow } = order
  // A landed deploy with no `Escrow` skips steps 3 and 4: never "finished well" (it is retried).
  if (order.escrowTransactions.some(isUnrecordedDeploy)) {
    pending.add("ESCROW_NOT_RECORDED")
  }
  const seen = new Set(
    order.escrowTransactions
      .filter(({ status }) => status === "CONFIRMED")
      .map(({ txHash }) => txHash)
  )

  let depositsDecided = false
  // A flood cut a read: what it did not show cannot hold the webhooks back (FR-031).
  let isFlooded = false
  if (escrow && isStellarContractAddress(escrow.contractId)) {
    const contractId = escrow.contractId

    // Step 3: the order's steps in ledger order: its own pending moves and every transaction it
    // did not send, judged as one action (#59 T046, F-05 FR-036).
    const { events, isComplete } = await readAllEvents(contractId)
    for (const { txHash } of events) seen.add(txHash)
    const context = {
      order,
      escrow,
      contractId,
      own: new Map(
        order.escrowTransactions.map((transaction) => [
          transaction.txHash,
          ownOf(transaction),
        ])
      ),
      isCut: !isComplete,
      requestId,
      log,
    }
    const outside = await applySteps(events, context)
    for (const reason of outside.pending) pending.add(reason)
    if (!isComplete) {
      isFlooded = true
      log.warn("reconcile.events_truncated", { orderId })
      // The escrow's flags, explained by what was read or by our own transactions (landed or on the way).
      const known = new Set<string>(outside.effects)
      for (const { action, status } of order.escrowTransactions) {
        if (status === "CONFIRMED" || OPEN.includes(status)) known.add(action)
      }
      await checkUnreadState(context, known)
    }

    // Step 4: deposits. CREATED → the deposit checks (once per run); later → the money rows.
    let isTrailWhole = false
    if (order.state === "CREATED") {
      const check =
        fundCheck !== undefined
          ? fundCheck
          : await recheckDeposit(orderId, { requestId })
      if (isLag(check)) pending.add("DEPOSIT_PENDING")
      else depositsDecided = true
      if (
        check?.result === "pending" &&
        check.reason === "DEPOSITS_TRUNCATED"
      ) {
        isFlooded = true
      }
    } else {
      const deposits = await recordDeposits(order, escrow, contractId, log)
      for (const txHash of deposits.seen) seen.add(txHash)
      isTrailWhole = deposits.isComplete
      if (!deposits.isComplete) {
        isFlooded = true
        log.warn("reconcile.trail_truncated", { orderId })
      }
    }

    // A party's step waits for custody (FR-006). Retried at once only when step 4 just gave it;
    // while the order stays CREATED nothing a read shows can apply it, so it holds no webhook back:
    // a later run (the scheduler watches open and closed orders) judges it once the state moves.
    if (pending.has("CUSTODY_PENDING")) {
      const { state } = await db.order.findUniqueOrThrow({
        where: { id: orderId },
        select: { state: true },
      })
      if (state === "CREATED") pending.delete("CUSTODY_PENDING")
    }

    // Step 5: the balance, only with a whole trail and nothing still being read.
    if (isTrailWhole && pending.size === 0) {
      await checkBalance(order, contractId, requestId, log)
    }
  }

  if (
    !isFlooded &&
    (await unseenEvents(orderId, startedAt, seen, depositsDecided)) > 0
  ) {
    pending.add("EVENT_NOT_VISIBLE")
  }

  const complete = pending.size === 0
  if (complete && escrow) {
    // Never backwards: an older run that ends later keeps the newer start.
    await db.escrow.updateMany({
      where: {
        id: escrow.id,
        OR: [{ reconciledAt: null }, { reconciledAt: { lt: startedAt } }],
      },
      data: { reconciledAt: startedAt },
    })
  }
  const result = { complete, pending: [...pending] }
  log.info("reconcile.done", { orderId, ...result })
  return result
}
