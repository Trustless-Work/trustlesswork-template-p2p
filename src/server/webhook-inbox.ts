import "server-only"

import { Prisma } from "@/generated/prisma/client"
import type { WebhookStatus } from "@/generated/prisma/enums"
import { db } from "@/lib/db"
import { clientEnv } from "@/lib/env"
import { createLogger, describeError } from "@/lib/logger"
import { isEscrowServiceError } from "@/lib/trustless-work/errors"
import type { InboxRow } from "@/lib/webhooks/envelope.schema"

/** Types that never need processing (escrow-integration §8, TW-WH-9). */
const NO_ACTION_TYPES = [
  "escrow.funded",
  "escrow.milestone_approved",
  "escrow.ttl_extended",
]
/** After this many attempts an event stops retrying itself; reconciliation of its order still covers it. */
export const MAX_ATTEMPTS = 10
/** An escrow reconciled this recently is left to the scheduler (research.md §6). */
export const COALESCE_MS = 10_000

const RETRYABLE: WebhookStatus[] = ["RECEIVED", "FAILED"]

export interface StoredEvent {
  readonly result: "created" | "duplicate"
  readonly status: WebhookStatus
}

function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002"
  )
}

/** The order of a contract: its escrow, or the deploy that predicted it before the escrow exists. */
async function orderIdOf(contractId: string): Promise<string | null> {
  const escrow = await db.escrow.findUnique({
    where: { contractId },
    select: { orderId: true },
  })
  if (escrow) return escrow.orderId

  const deploy = await db.escrowTransaction.findFirst({
    where: { contractId, action: "DEPLOY" },
    select: { orderId: true },
  })
  return deploy?.orderId ?? null
}

/**
 * Stores the envelope once, before the answer (FR-009). An event that needs no processing is
 * stored as ignored, so a retry of it is still a duplicate (FR-011).
 */
export async function storeEvent(row: InboxRow): Promise<StoredEvent> {
  const { ignored, ...columns } = row
  const orderId =
    row.contractId === null ? null : await orderIdOf(row.contractId)
  const needsNothing =
    ignored !== null ||
    orderId === null ||
    row.network !== clientEnv.stellar.network ||
    NO_ACTION_TYPES.includes(row.type)
  const status: WebhookStatus = needsNothing ? "IGNORED" : "RECEIVED"

  try {
    await db.webhookEvent.create({
      data: { ...columns, orderId, status, lastError: ignored },
    })
    return { result: "created", status }
  } catch (error) {
    if (!isUniqueViolation(error)) throw error
    return { result: "duplicate", status }
  }
}

/** Reads the order's escrow from the chain and confirms what it finds: `reconcileOrder` of #56. */
export type ReconcileOrder = (
  orderId: string,
  options: { readonly requestId: string }
) => Promise<{ readonly complete: boolean }>

/** A reconciliation that did not finish well: a source had not shown everything yet (#56). */
export const RECONCILE_PENDING = "RECONCILE_PENDING"

export type ProcessResult =
  /** The order was reconciled for this event. */
  | "processed"
  /** A reconciliation that started after the event arrived already covered it. */
  | "covered"
  /** Left `RECEIVED` for the scheduler: nothing to reconcile with yet, or reconciled seconds ago. */
  | "deferred"
  /** Left `FAILED` with a short reason, ready for retry: an error, or a source not up to date yet. */
  | "failed"
  /** Not this caller's: ignored, finished, out of attempts, or claimed by another run. */
  | "skipped"

interface ProcessOptions {
  readonly requestId: string
  /** Without it nobody can look at the order, so the event stays ready for the scheduler. */
  readonly reconcile?: ReconcileOrder
  readonly now?: Date
}

/** A stable code for `lastError`: never an upstream message (data-model.md). */
function errorCodeOf(error: unknown): string {
  const code = isEscrowServiceError(error)
    ? (error.code ?? `TRUSTLESS_WORK_${error.kind.toUpperCase()}`)
    : error instanceof Error && "code" in error
      ? error.code
      : undefined
  return typeof code === "string" && /^[A-Z][A-Z0-9_]{0,79}$/.test(code)
    ? code
    : "UNEXPECTED"
}

/**
 * One processing attempt (FR-010). Safe from the webhook's `after()` and from the scheduler at
 * the same time: a claim compares and sets `attempts`, and only the claimer writes the outcome.
 */
export async function processEvent(
  id: string,
  { requestId, reconcile, now = new Date() }: ProcessOptions
): Promise<ProcessResult> {
  const log = createLogger({ requestId, action: "webhook.process" })
  const event = await db.webhookEvent.findUnique({
    where: { id },
    select: {
      status: true,
      attempts: true,
      receivedAt: true,
      orderId: true,
      order: { select: { escrow: { select: { reconciledAt: true } } } },
    },
  })
  if (
    !event ||
    event.orderId === null ||
    !RETRYABLE.includes(event.status) ||
    event.attempts >= MAX_ATTEMPTS
  ) {
    return "skipped"
  }

  const seen = { id, attempts: event.attempts, status: { in: RETRYABLE } }
  const reconciledAt = event.order?.escrow?.reconciledAt ?? null
  if (reconciledAt !== null && reconciledAt >= event.receivedAt) {
    const { count } = await db.webhookEvent.updateMany({
      where: seen,
      data: { status: "PROCESSED", processedAt: now, lastError: null },
    })
    return count === 1 ? "covered" : "skipped"
  }
  if (!reconcile) return "deferred"
  if (
    reconciledAt !== null &&
    now.getTime() - reconciledAt.getTime() < COALESCE_MS
  ) {
    return "deferred"
  }

  const claim = await db.webhookEvent.updateMany({
    where: seen,
    data: { attempts: { increment: 1 } },
  })
  if (claim.count === 0) return "skipped"
  const attempts = event.attempts + 1
  const ours = { id, attempts }

  const fail = async (lastError: string) => {
    await db.webhookEvent.updateMany({
      where: ours,
      data: { status: "FAILED", lastError },
    })
    if (attempts >= MAX_ATTEMPTS) {
      log.error("webhook.retries_exhausted", {
        alert: true,
        eventId: id,
        orderId: event.orderId,
        lastError,
      })
    }
    return "failed" as const
  }

  let complete: boolean
  try {
    ;({ complete } = await reconcile(event.orderId, { requestId }))
  } catch (error) {
    log.warn("webhook.process_failed", {
      eventId: id,
      attempts,
      ...describeError(error),
    })
    return fail(errorCodeOf(error))
  }
  // "Not yet" is never "processed": the event waits for a read that shows its effect.
  if (!complete) {
    log.info("webhook.process_pending", { eventId: id, attempts })
    return fail(RECONCILE_PENDING)
  }

  await db.webhookEvent.updateMany({
    where: ours,
    data: { status: "PROCESSED", processedAt: now, lastError: null },
  })
  return "processed"
}
