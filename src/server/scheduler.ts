import "server-only"

import { ORDER_STATES } from "@/domain/order"
import { isFinalState } from "@/domain/order-state-machine"
import type { Prisma } from "@/generated/prisma/client"
import { db } from "@/lib/db"
import { createLogger, describeError } from "@/lib/logger"
import {
  type CallMeter,
  newCallMeter,
  withCallMeter,
} from "@/lib/trustless-work/call-meter"
import { isEscrowServiceError } from "@/lib/trustless-work/errors"

import { confirmEscrowTransaction } from "./escrow-transactions"
import { ALERT } from "./hold"
import { reconcileOrder } from "./reconciliation"
import { MAX_ATTEMPTS, processEvent } from "./webhook-inbox"

/** contracts/webhooks-api.md, `GET /api/cron/tick`. */
export const TICK_BUDGET_MS = 25_000
export const TICK_BATCH = 25
export const TICK_TW_CALLS = 30
/** No new order (or event, which reconciles one) starts with fewer calls left. */
export const MIN_CALLS_TO_START = 5
const SETTLE_MS = 30_000
const CLOSED_WINDOW_MS = 7 * 24 * 3600_000
const CLOSED_EVERY_MS = 3600_000
const CHALLENGE_GRACE_MS = 24 * 3600_000
const DEFAULT_RETRY_AFTER_S = 60
/** Trustless Work waits at most a day after a `Retry-After` (TW-WH-7): so does the tick. */
const MAX_RETRY_AFTER_S = 24 * 3600

const FINAL = ORDER_STATES.filter(isFinalState)

/** What one item of a step came to. */
export type ItemResult = "confirmed" | "failed" | "notYet"

/** The server functions behind the steps: the real ones, or fakes in a test. */
export interface TickOperations {
  confirm(txId: string, options: { requestId: string }): Promise<ItemResult>
  process(eventId: string, options: { requestId: string }): Promise<ItemResult>
  reconcile(
    orderId: string,
    options: { requestId: string }
  ): Promise<ItemResult>
}

export const realOperations: TickOperations = {
  async confirm(txId, options) {
    // Settles by hash only: a step's move needs the key and its order's earlier steps, so the
    // order's reconciliation applies it in ledger order (FR-036).
    const { status } = await confirmEscrowTransaction(txId, {
      ...options,
      deferSteps: true,
    })
    if (status === "CONFIRMED") return "confirmed"
    return status === "FAILED" || status === "EXPIRED" ? "failed" : "notYet"
  },
  async process(eventId, { requestId }) {
    const result = await processEvent(eventId, {
      requestId,
      reconcile: reconcileOrder,
    })
    if (result === "processed" || result === "covered") return "confirmed"
    return result === "failed" ? "failed" : "notYet"
  },
  async reconcile(orderId, options) {
    const { complete } = await reconcileOrder(orderId, options)
    return complete ? "confirmed" : "notYet"
  },
}

/**
 * Kept between ticks in module memory (plan.md, Scheduler): the pause after a 429, and where each
 * order queue stopped. Lost on a restart, which only restarts the rotation at a random order.
 */
export interface SchedulerMemory {
  /** Epoch ms until which the steps that use the Trustless Work key are skipped. */
  keyPausedUntil: number
  /** The last order visited in each queue: the next tick starts after it. */
  readonly cursors: { open?: string; closed?: string }
}

export function newSchedulerMemory(): SchedulerMemory {
  return { keyPausedUntil: 0, cursors: {} }
}

const memory = newSchedulerMemory()

export interface TickOptions {
  readonly requestId: string
  readonly now?: Date
  readonly budgetMs?: number
  readonly batch?: number
  readonly twCalls?: number
  readonly operations?: TickOperations
  readonly memory?: SchedulerMemory
  /** Milliseconds since an arbitrary origin; only differences are used. */
  readonly clock?: () => number
  readonly random?: () => number
}

export interface TickSummary {
  readonly transactions: number
  readonly events: number
  readonly orders: number
  readonly challengesDeleted: number
  readonly stoppedEarly: boolean
  readonly rateLimited: boolean
  readonly twCalls: number
  readonly ms: number
}

type Results = Record<ItemResult | "errors", number>

interface Run {
  readonly requestId: string
  readonly now: Date
  readonly batch: number
  readonly twCalls: number
  readonly operations: TickOperations
  readonly memory: SchedulerMemory
  readonly random: () => number
  readonly meter: CallMeter
  readonly results: Results
  readonly log: ReturnType<typeof createLogger>
  /** Orders already reconciled in this run, by an event or by the orders step. */
  readonly visited: Set<string>
  isOutOfTime(): boolean
  stoppedEarly: boolean
}

/** True while the key may be used: no 429 in this run or a pause still running, calls left. */
function mayUseKey(run: Run): boolean {
  if (run.meter.rateLimited) return false
  if (run.now.getTime() < run.memory.keyPausedUntil) return false
  return run.twCalls - run.meter.calls >= MIN_CALLS_TO_START
}

/** Runs one item; an error is counted and logged by name, and never stops the tick. */
async function attempt(
  run: Run,
  step: string,
  id: string,
  work: () => Promise<ItemResult>
): Promise<void> {
  try {
    run.results[await work()] += 1
  } catch (error) {
    run.results.errors += 1
    run.log.warn("cron.item_failed", { step, id, ...describeError(error) })
    if (isEscrowServiceError(error) && error.kind === "rate_limited") {
      // The meter saw the answer already; this covers a 429 the adapter did not fetch itself.
      run.meter.rateLimited = true
      run.meter.retryAfterSeconds ??= error.retryAfterSeconds
    }
  }
}

/** Step 1: only the network ends a transaction (#48). Needs no key of its own. */
async function transactionsStep(run: Run): Promise<number> {
  const due = await db.escrowTransaction.findMany({
    where: {
      OR: [
        { status: "BUILT", expiresAt: { lt: run.now } },
        {
          status: "SUBMITTED",
          submittedAt: { lt: new Date(run.now.getTime() - SETTLE_MS) },
        },
      ],
    },
    select: { id: true },
    orderBy: { builtAt: "asc" },
    take: run.batch,
  })
  let count = 0
  for (const { id } of due) {
    if (run.isOutOfTime()) {
      run.stoppedEarly = true
      break
    }
    count += 1
    await attempt(run, "transactions", id, () =>
      run.operations.confirm(id, { requestId: run.requestId })
    )
  }
  return count
}

/** Step 2: events left over by `after()`, oldest first. Each one reconciles its order. */
async function eventsStep(run: Run): Promise<number> {
  if (!mayUseKey(run)) return 0
  const due = await db.webhookEvent.findMany({
    where: {
      status: { in: ["RECEIVED", "FAILED"] },
      receivedAt: { lt: new Date(run.now.getTime() - SETTLE_MS) },
      attempts: { lt: MAX_ATTEMPTS },
      orderId: { not: null },
    },
    select: { id: true, orderId: true },
    orderBy: { receivedAt: "asc" },
    take: run.batch,
  })
  let count = 0
  for (const { id, orderId } of due) {
    if (run.isOutOfTime() || !mayUseKey(run)) {
      run.stoppedEarly = true
      break
    }
    count += 1
    if (orderId) run.visited.add(orderId)
    await attempt(run, "events", id, () =>
      run.operations.process(id, { requestId: run.requestId })
    )
  }
  return count
}

type Queue = "open" | "closed"

function queueWhere(queue: Queue, now: Date): Prisma.OrderWhereInput {
  if (queue === "open") {
    // An escrow, or a confirmed deploy whose `Escrow` is not recorded yet: both need a look.
    return {
      state: { notIn: FINAL },
      OR: [
        { escrow: { isNot: null } },
        {
          escrowTransactions: {
            some: { action: "DEPLOY", status: "CONFIRMED" },
          },
        },
      ],
    }
  }
  return {
    state: { in: FINAL },
    closedAt: { gte: new Date(now.getTime() - CLOSED_WINDOW_MS) },
    escrow: {
      is: {
        OR: [
          { reconciledAt: null },
          {
            reconciledAt: { lt: new Date(now.getTime() - CLOSED_EVERY_MS) },
          },
        ],
      },
    },
  }
}

/**
 * The next orders of a queue, in a rotation by id that starts after the last one visited and
 * wraps around. An order that never finishes well cannot keep the others out: every order of the
 * queue gets its turn before any gets a second one. Without a cursor (first tick, restart) the
 * rotation starts at a random order.
 */
async function nextOrders(
  run: Run,
  queue: Queue,
  take: number
): Promise<string[]> {
  if (take <= 0) return []
  const where = queueWhere(queue, run.now)
  let cursor = run.memory.cursors[queue]
  let fromCursor = false
  if (cursor === undefined) {
    const total = await db.order.count({ where })
    if (total === 0) return []
    const start = await db.order.findFirst({
      where,
      select: { id: true },
      orderBy: { id: "asc" },
      skip: Math.floor(run.random() * total),
    })
    if (!start) return []
    cursor = start.id
    fromCursor = true
  }
  const select = { id: true } as const
  const after = await db.order.findMany({
    where: {
      AND: [where, { id: fromCursor ? { gte: cursor } : { gt: cursor } }],
    },
    select,
    orderBy: { id: "asc" },
    take,
  })
  const before =
    after.length < take
      ? await db.order.findMany({
          where: {
            AND: [where, { id: fromCursor ? { lt: cursor } : { lte: cursor } }],
          },
          select,
          orderBy: { id: "asc" },
          take: take - after.length,
        })
      : []
  return [...after, ...before].map(({ id }) => id)
}

/** Step 3: open orders first, then closed ones of the last 7 days, at most hourly. */
async function ordersStep(run: Run): Promise<number> {
  let count = 0
  for (const queue of ["open", "closed"] as const) {
    if (!mayUseKey(run)) break
    const ids = await nextOrders(run, queue, run.batch - count)
    for (const orderId of ids) {
      if (run.isOutOfTime() || !mayUseKey(run)) {
        run.stoppedEarly = true
        return count
      }
      run.memory.cursors[queue] = orderId
      if (run.visited.has(orderId)) continue
      run.visited.add(orderId)
      count += 1
      await attempt(run, "orders", orderId, () =>
        run.operations.reconcile(orderId, { requestId: run.requestId })
      )
    }
  }
  return count
}

/** Step 4: sign-in challenges expired for more than a day. Needs no key. */
async function challengesStep(run: Run): Promise<number> {
  const { count } = await db.authChallenge.deleteMany({
    where: {
      expiresAt: { lt: new Date(run.now.getTime() - CHALLENGE_GRACE_MS) },
    },
  })
  return count
}

/**
 * One scheduler run (contracts/webhooks-api.md). F-06 and F-07 add their steps before "orders".
 * Every Trustless Work call inside is counted at the fetch; the first 429 stops the key steps
 * for this run and, until `Retry-After` ends, for the next ones.
 */
export async function runTick({
  requestId,
  now = new Date(),
  budgetMs = TICK_BUDGET_MS,
  batch = TICK_BATCH,
  twCalls = TICK_TW_CALLS,
  operations = realOperations,
  memory: kept = memory,
  clock = () => performance.now(),
  random = Math.random,
}: TickOptions): Promise<TickSummary> {
  const startedAt = clock()
  const meter = newCallMeter()
  const wasPaused = now.getTime() < kept.keyPausedUntil
  const run: Run = {
    requestId,
    now,
    batch,
    twCalls,
    operations,
    memory: kept,
    random,
    meter,
    results: { confirmed: 0, failed: 0, notYet: 0, errors: 0 },
    log: createLogger({ requestId, action: "cron.tick" }),
    visited: new Set(),
    isOutOfTime: () => clock() - startedAt >= budgetMs,
    stoppedEarly: false,
  }

  const { transactions, events, orders } = await withCallMeter(
    meter,
    async () => {
      // In order: each step sees what the one before it settled.
      const transactions = await transactionsStep(run)
      const events = await eventsStep(run)
      const orders = await ordersStep(run)
      return { transactions, events, orders }
    }
  )
  const challengesDeleted = await challengesStep(run)

  if (meter.rateLimited) {
    const seconds = Math.min(
      meter.retryAfterSeconds ?? DEFAULT_RETRY_AFTER_S,
      MAX_RETRY_AFTER_S
    )
    kept.keyPausedUntil = Math.max(
      kept.keyPausedUntil,
      now.getTime() + seconds * 1000
    )
  }
  const rateLimited = meter.rateLimited || wasPaused
  const alerts = await db.auditLog.count({
    where: { requestId, action: ALERT },
  })

  const summary: TickSummary = {
    transactions,
    events,
    orders,
    challengesDeleted,
    stoppedEarly: run.stoppedEarly || rateLimited,
    rateLimited,
    twCalls: meter.calls,
    ms: Math.round(clock() - startedAt),
  }
  run.log.info("cron.tick", { ...summary, ...run.results, alerts })
  return summary
}
