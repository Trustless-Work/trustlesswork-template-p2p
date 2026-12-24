import "server-only"

import type { DepositCheck } from "@/domain/deposit-verification"
import {
  depositRowsOf,
  type TrailEntry,
  wholeTransactions,
} from "@/domain/money-movements"
import type { EscrowTxStatus } from "@/generated/prisma/enums"
import { db } from "@/lib/db"
import { serverEnv } from "@/lib/env/server"
import { createLogger, type Logger } from "@/lib/logger"
import { trustlessWork } from "@/lib/trustless-work/client"
import type { EscrowEvent } from "@/lib/trustless-work/schemas"
import { isStellarContractAddress, type StellarContractAddress } from "@/types"

import { recheckDeposit } from "./deposit-verification"
import { escrowAssetContractId } from "./escrow-config"
import { confirmEscrowTransaction } from "./escrow-transactions"

/** An order escrow has fewer than 10 events and a few deposits: past these bounds the read is cut. */
export const MAX_EVENT_PAGES = 20
export const MAX_TRAIL_PAGES = 20
/** At most this many entries left out of the money rows are logged by name. */
const MAX_LOGGED_LEFT_OUT = 20

const OPEN: EscrowTxStatus[] = ["BUILT", "SUBMITTED"]

/** Why a reconciliation did not finish well: a source has not shown everything yet. */
export type PendingReason =
  /** An order transaction is not on the network yet, or the network could not be read. */
  | "TRANSACTION_PENDING"
  /** The deposit checks wait for the read-model (any pending reason but a short balance). */
  | "DEPOSIT_PENDING"
  /** A confirmed deploy whose `Escrow` is not recorded yet (read failed, settings, mismatch). */
  | "ESCROW_NOT_RECORDED"
  /**
   * More events or deposits than the bounds. Every run reads again from the first page, so what lies
   * past the bound is never read: the order stays incomplete (escrow-integration.md §8).
   */
  | "EVENTS_TRUNCATED"
  | "DEPOSITS_TRUNCATED"
  /** An outside action nobody judges yet (#59): kept for the scheduler, never accepted in silence. */
  | "OUTSIDE_ACTION_UNJUDGED"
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

/**
 * Kinds of the events read that no stranger-proof rule needs (research.md §7, T014): the deploy is
 * ours, deposits are step 4, and an approval alone moves nothing (TW-LC-2).
 */
const SKIPPED_KINDS = ["tw_init", "tw_fund", "tw_ms_approve"]

/** Where the signer of each kind seen in T014 is: `actor` came null on every live row. */
const SIGNER_FIELDS = [
  "signer",
  "serviceProvider",
  "releaseSigner",
  "disputeResolver",
  "admin",
  "approver",
  "funder",
] as const

function signerOf(event: EscrowEvent): string | null {
  if (event.actor) return event.actor
  for (const field of SIGNER_FIELDS) {
    const value = event.payload[field]
    if (typeof value === "string" && value.length > 0) return value
  }
  return null
}

/**
 * The outside-action check of #59 (research.md §7): accept and adopt, or alert with or without a
 * hold. Until #59 plugs in its verifiers, every such event is "unjudged": the reconciliation does
 * not finish well, so the event stays for the scheduler and is never marked covered or accepted.
 */
export type OutsideActionVerdict = "unjudged"

function checkOutsideAction(): OutsideActionVerdict {
  return "unjudged"
}

async function readAllEvents(
  contractId: StellarContractAddress
): Promise<{ events: EscrowEvent[]; isComplete: boolean }> {
  const events: EscrowEvent[] = []
  let cursor: string | undefined
  for (let page = 0; page < MAX_EVENT_PAGES; page += 1) {
    const { data, hasMore, nextCursor } =
      await trustlessWork().readEscrowEvents(contractId, cursor)
    events.push(...data)
    if (!hasMore || !nextCursor) return { events, isComplete: true }
    cursor = nextCursor
  }
  return { events, isComplete: false }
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

/** Short balance is the seller's to fix, read from the chain: finished. Any other wait is lag. */
function isLag(check: DepositCheck | null): boolean {
  return check?.result === "pending" && check.reason !== "BALANCE_SHORT"
}

interface LoadedOrder {
  readonly id: string
  readonly state: string
  readonly assetCode: string
  readonly assetIssuer: string
  readonly buyerAddress: string
  readonly sellerAddress: string
  readonly escrow: {
    readonly id: string
    readonly contractId: string
  } | null
  readonly escrowTransactions: readonly {
    readonly id: string
    readonly action: string
    readonly status: EscrowTxStatus
    readonly txHash: string
    readonly escrowId: string | null
  }[]
}

/** Not settled yet, or a deploy that landed but whose `Escrow` is not recorded (its effect). */
type OrderTransaction = LoadedOrder["escrowTransactions"][number]

function isUnrecordedDeploy({ action, status, escrowId }: OrderTransaction) {
  return action === "DEPLOY" && status === "CONFIRMED" && escrowId === null
}

function needsConfirm(transaction: OrderTransaction): boolean {
  return OPEN.includes(transaction.status) || isUnrecordedDeploy(transaction)
}

function loadOrder(orderId: string): Promise<LoadedOrder> {
  return db.order.findUniqueOrThrow({
    where: { id: orderId },
    select: {
      id: true,
      state: true,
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
          escrowId: true,
        },
        orderBy: { builtAt: "asc" },
      },
    },
  })
}

/** Addresses that hold a role in the order's escrow, or are the platform's (research.md §7). */
function rolesOf(order: LoadedOrder): Set<string> {
  const wallets = serverEnv.escrow.platformAddresses
  return new Set(
    [
      order.buyerAddress,
      order.sellerAddress,
      wallets?.platform,
      wallets?.settlementResolver,
      wallets?.admin,
      wallets?.arbiter,
    ].filter((address): address is string => Boolean(address))
  )
}

/** Step 3: the events of the escrow that are not the order's own transactions. */
function judgeEvents(
  order: LoadedOrder,
  events: readonly EscrowEvent[],
  log: Logger
): PendingReason[] {
  const own = new Set(order.escrowTransactions.map(({ txHash }) => txHash))
  const roles = rolesOf(order)
  const pending: PendingReason[] = []
  for (const event of events) {
    if (own.has(event.txHash) || SKIPPED_KINDS.includes(event.kind)) continue
    const signer = signerOf(event)
    if (signer !== null && !roles.has(signer)) {
      log.info("reconcile.foreign_actor", {
        orderId: order.id,
        kind: event.kind,
        txHash: event.txHash,
      })
      continue
    }
    if (checkOutsideAction() === "unjudged") {
      log.warn("reconcile.outside_action_unjudged", {
        orderId: order.id,
        kind: event.kind,
        txHash: event.txHash,
      })
      pending.push("OUTSIDE_ACTION_UNJUDGED")
    }
  }
  return pending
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

  // Steps 1 and 2: the order's open transactions, by hash; their effects run inside.
  const before = await loadOrder(orderId)
  let fundCheck: DepositCheck | null | undefined
  for (const transaction of before.escrowTransactions) {
    if (!needsConfirm(transaction)) continue
    const status = await confirmEscrowTransaction(transaction.id, {
      requestId,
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
  if (escrow && isStellarContractAddress(escrow.contractId)) {
    const contractId = escrow.contractId

    // Step 3: every event, oldest first; the outside actions go to #59's check.
    const { events, isComplete } = await readAllEvents(contractId)
    if (!isComplete) pending.add("EVENTS_TRUNCATED")
    for (const { txHash } of events) seen.add(txHash)
    for (const reason of judgeEvents(order, events, log)) pending.add(reason)

    // Step 4: deposits. CREATED → the deposit checks (once per run); later → the money rows.
    if (order.state === "CREATED") {
      const check =
        fundCheck !== undefined
          ? fundCheck
          : await recheckDeposit(orderId, { requestId })
      if (isLag(check)) pending.add("DEPOSIT_PENDING")
      else depositsDecided = true
    } else {
      const deposits = await recordDeposits(order, escrow, contractId, log)
      for (const txHash of deposits.seen) seen.add(txHash)
      if (!deposits.isComplete) pending.add("DEPOSITS_TRUNCATED")
    }
  }

  if ((await unseenEvents(orderId, startedAt, seen, depositsDecided)) > 0) {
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
