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
import { EXCESS_CALLS, type ExcessOutcome, returnExcess } from "./excess"
import { ALERT } from "./hold"
import { hasSettlementKeys, hasSettlementResolverKey } from "./platform-signer"
import { reconcileOrder } from "./reconciliation"
import { MAX_ATTEMPTS, processEvent } from "./webhook-inbox"

/** contracts/webhooks-api.md, `GET /api/cron/tick`. */
export const TICK_BUDGET_MS = 25_000
export const TICK_BATCH = 25
export const TICK_TW_CALLS = 30
/** No new order (or event, which reconciles one) starts with fewer calls left. */
export const MIN_CALLS_TO_START = 5
/**
 * Closed orders visited first in every run, before the open ones (#71): their guaranteed share, so
 * busy open orders never starve the excess watch. Open orders keep the rest of the run.
 */
export const CLOSED_SHARE = 1
/**
 * F-06 (research §7): the limits step's own share of the run's calls, at most half. With visits of
 * at most `MIN_CALLS_TO_START` calls it never passes it, and the closed share (3 + `EXCESS_CALLS`)
 * and one more reconciliation always fit next to it: 15 + 7 + 5 = 27 of 30.
 */
export const LIMITS_CALLS = 15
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

/**
 * What one visit of the limits step came to (contract §5): `decided` (an intent accepted, or the
 * confirmation timeout's dispute sent), `settled` (the order reached `CANCELLED` or `IN_DISPUTE`),
 * `waiting` (a step taken, or nothing to do yet).
 */
export type LimitOutcome = "decided" | "settled" | "waiting"

/** The server functions behind the steps: the real ones, or fakes in a test. */
export interface TickOperations {
  confirm(txId: string, options: { requestId: string }): Promise<ItemResult>
  process(eventId: string, options: { requestId: string }): Promise<ItemResult>
  reconcile(
    orderId: string,
    options: { requestId: string }
  ): Promise<ItemResult>
  /** #71: right after a closed order's complete reconciliation. */
  returnExcess(
    orderId: string,
    options: { requestId: string }
  ): Promise<ExcessOutcome>
  /** Whether the excess return can be signed (the settlement resolver key). */
  hasExcessSigner(): boolean
  /**
   * F-06 (#78 implements it): up to `take` orders whose time limit or settlement needs a step (not
   * held, not final; an intent set, or past the deadline of their state), by id, starting after
   * `after` and wrapping around. Database only: no Trustless Work call. Without the platform keys
   * (`hasKeys` false) only orders with no escrow are due (a deposit timeout needs no key and no
   * call, and frees the offer's liquidity); `needKeys` counts the due orders left out for that
   * (0 with the keys).
   */
  dueLimits(
    now: Date,
    options: {
      readonly take: number
      readonly after?: string
      readonly hasKeys: boolean
    }
  ): Promise<{ due: string[]; needKeys: number }>
  /** F-06 (#77, #78): one step of a due order, at most `MIN_CALLS_TO_START` Trustless Work calls. */
  advanceLimit(
    orderId: string,
    options: { requestId: string; now: Date }
  ): Promise<LimitOutcome>
  /** Whether a settlement can be signed: the platform wallet and the settlement resolver (FR-029). */
  hasSettlementKeys(): boolean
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
  returnExcess: (orderId, options) => returnExcess(orderId, options),
  hasExcessSigner: hasSettlementResolverKey,
  // F-06 Shared: the limits step runs, but nothing is due until #78 wires `dueLimits` and
  // `advanceLimit` to `src/server/time-limits.ts` here. Until then no order is ever visited.
  dueLimits: async () => ({ due: [], needKeys: 0 }),
  advanceLimit: async () => "waiting",
  hasSettlementKeys,
}

/**
 * Kept between ticks in module memory (plan.md, Scheduler): the pause after a 429, and where each
 * order queue stopped. Lost on a restart, which only restarts the rotation at a random order.
 */
export interface SchedulerMemory {
  /** Epoch ms until which the steps that use the Trustless Work key are skipped. */
  keyPausedUntil: number
  /** The last order visited in each queue: the next tick starts after it. */
  readonly cursors: { open?: string; closed?: string; limits?: string }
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

/** The limits step of one run (contract §5). `deferred`: due orders left for a later run. */
export interface LimitsSummary {
  visited: number
  decided: number
  settled: number
  deferred: number
}

export interface TickSummary {
  readonly transactions: number
  readonly limits: Readonly<LimitsSummary>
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
  readonly limits: LimitsSummary
  /** The excess step this run: returns sent, and looks put off for lack of calls. */
  readonly excess: {
    returned: number
    deferred: number
    signerMissing: boolean
  }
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

/**
 * Step 2 (F-06, research §7): the time limits and the settlements, with their own share
 * (`LIMITS_CALLS`) and their own rotation. One step per order per visit; a visit starts only with at
 * least `MIN_CALLS_TO_START` calls left in the share and in the run, so a visit of 0 calls (a
 * deposit timeout without an escrow) never stops the others. Without both platform keys only those
 * start; the others are put off, logged once per run (FR-029). An error is counted and the next
 * order goes on.
 */
async function limitsStep(run: Run): Promise<void> {
  const { due, needKeys } = await run.operations.dueLimits(run.now, {
    take: run.batch,
    after: run.memory.cursors.limits,
    hasKeys: run.operations.hasSettlementKeys(),
  })
  if (needKeys > 0) {
    run.limits.deferred += needKeys
    run.log.warn("cron.limits_off", { reason: "NO_SETTLEMENT_KEYS" })
  }
  const start = run.meter.calls
  for (const [index, orderId] of due.entries()) {
    const shareLeft = LIMITS_CALLS - (run.meter.calls - start)
    if (run.isOutOfTime() || !mayUseKey(run)) run.stoppedEarly = true
    if (run.stoppedEarly || shareLeft < MIN_CALLS_TO_START) {
      run.limits.deferred += due.length - index
      return
    }
    run.memory.cursors.limits = orderId
    run.limits.visited += 1
    await attempt(run, "limits", orderId, async () => {
      const outcome = await run.operations.advanceLimit(orderId, {
        requestId: run.requestId,
        now: run.now,
      })
      if (outcome !== "waiting") run.limits[outcome] += 1
      return outcome === "waiting" ? "notYet" : "confirmed"
    })
  }
}

/**
 * Step 3 (#71, moved by F-06): the closed queue's guaranteed share, right after the limits and
 * before the events, so neither can spend it first (research §7).
 */
async function closedShareStep(run: Run): Promise<number> {
  if (!mayUseKey(run)) return 0
  let count = 0
  for (const orderId of await nextOrders(run, "closed", CLOSED_SHARE)) {
    if (run.isOutOfTime() || !mayUseKey(run)) {
      run.stoppedEarly = true
      break
    }
    if (await visitOrder(run, "closed", orderId)) count += 1
  }
  return count
}

/** Step 4: events left over by `after()`, oldest first. Each one reconciles its order. */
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

/**
 * #71, right after a closed order's complete reconciliation (contract §6): the excess return. It
 * costs no Trustless Work call unless the money rows show an excess, then `EXCESS_CALLS`; it never
 * starts without them left, so the run stays within its budget. Put off, it runs at the order's
 * next visit (at most hourly). Without the resolver key it is logged once per run, not per order.
 */
async function excessStep(run: Run, orderId: string): Promise<void> {
  if (!run.operations.hasExcessSigner()) {
    if (!run.excess.signerMissing) {
      run.excess.signerMissing = true
      run.log.warn("cron.excess_off", { reason: "NO_SETTLEMENT_RESOLVER_KEY" })
    }
    return
  }
  if (!mayUseKey(run) || run.twCalls - run.meter.calls < EXCESS_CALLS) {
    run.excess.deferred += 1
    return
  }
  try {
    const outcome = await run.operations.returnExcess(orderId, {
      requestId: run.requestId,
    })
    if (outcome === "sent") run.excess.returned += 1
  } catch (error) {
    run.results.errors += 1
    run.log.warn("cron.item_failed", {
      step: "excess",
      id: orderId,
      ...describeError(error),
    })
  }
}

/** One order of a queue: its reconciliation, then, for a closed one, the excess step. */
async function visitOrder(
  run: Run,
  queue: Queue,
  orderId: string
): Promise<boolean> {
  run.memory.cursors[queue] = orderId
  if (run.visited.has(orderId)) return false
  run.visited.add(orderId)
  let result: ItemResult | null = null
  await attempt(run, "orders", orderId, async () => {
    result = await run.operations.reconcile(orderId, {
      requestId: run.requestId,
    })
    return result
  })
  // Only after a complete reconciliation: the late deposits are in the money rows.
  if (queue === "closed" && result === "confirmed") {
    await excessStep(run, orderId)
  }
  return true
}

/**
 * Step 5: the open orders, then more closed ones of the last 7 days, each at most hourly, with what
 * is left. `count` starts with the closed share's visits: one batch for both.
 */
async function ordersStep(run: Run, visited: number): Promise<number> {
  let count = visited
  const queues: Queue[] = ["open", "closed"]
  for (const queue of queues) {
    if (!mayUseKey(run)) break
    const ids = await nextOrders(run, queue, run.batch - count)
    for (const orderId of ids) {
      if (run.isOutOfTime() || !mayUseKey(run)) {
        run.stoppedEarly = true
        return count
      }
      if (await visitOrder(run, queue, orderId)) count += 1
    }
  }
  return count
}

/** Step 6: sign-in challenges expired for more than a day. Needs no key. */
async function challengesStep(run: Run): Promise<number> {
  const { count } = await db.authChallenge.deleteMany({
    where: {
      expiresAt: { lt: new Date(run.now.getTime() - CHALLENGE_GRACE_MS) },
    },
  })
  return count
}

/**
 * One scheduler run (contracts/webhooks-api.md): transactions → limits (F-06) → closed share →
 * events → open orders → more closed orders → challenges. F-07 adds its steps before "orders".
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
    limits: { visited: 0, decided: 0, settled: 0, deferred: 0 },
    excess: { returned: 0, deferred: 0, signerMissing: false },
    isOutOfTime: () => clock() - startedAt >= budgetMs,
    stoppedEarly: false,
  }

  const { transactions, events, orders } = await withCallMeter(
    meter,
    async () => {
      // In order: each step sees what the one before it settled.
      const transactions = await transactionsStep(run)
      await limitsStep(run)
      const closed = await closedShareStep(run)
      const events = await eventsStep(run)
      const orders = await ordersStep(run, closed)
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
    limits: { ...run.limits },
    events,
    orders,
    challengesDeleted,
    stoppedEarly: run.stoppedEarly || rateLimited,
    rateLimited,
    twCalls: meter.calls,
    ms: Math.round(clock() - startedAt),
  }
  run.log.info("cron.tick", {
    ...summary,
    ...run.results,
    alerts,
    excessReturned: run.excess.returned,
    excessDeferred: run.excess.deferred,
  })
  return summary
}
