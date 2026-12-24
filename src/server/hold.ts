import "server-only"

import type { OrderState } from "@/domain/order"
import { findTextProblem, toPlainText } from "@/domain/plain-text"
import type { Prisma } from "@/generated/prisma/client"
import { ApiError } from "@/lib/api/api-error"
import { writeAuditLog } from "@/lib/api/audit-log"
import { db } from "@/lib/db"
import { createLogger } from "@/lib/logger"

import { clearHold } from "./order-transitions"

// The operator's side of a hold (`OD-B20`). Apart from integrity.ts so that `pnpm orders:lift-hold`
// loads no Trustless Work code.

/** The audit action of an integrity alert (data-model). */
export const ALERT = "INTEGRITY_ALERT"
const LIFTED = "HOLD_LIFTED"
export const MAX_LIFT_REASON = 500

/** Takes the lock of the order row for the rest of the caller's transaction. */
export async function lockOrder(
  tx: Prisma.TransactionClient,
  orderId: string
): Promise<{ holdAt: Date | null; holdCode: string | null } | null> {
  const [row] = await tx.$queryRaw<
    { holdAt: Date | null; holdCode: string | null }[]
  >`SELECT "holdAt", "holdCode" FROM "Order" WHERE "id" = ${orderId}::uuid FOR UPDATE`
  return row ?? null
}

export interface HoldView {
  readonly orderId: string
  readonly state: OrderState
  readonly holdAt: Date | null
  readonly holdCode: string | null
  /** The latest alerts, newest first. */
  readonly alerts: readonly {
    readonly createdAt: Date
    readonly code: string | null
    readonly txHash: string | null
  }[]
}

const LATEST_ALERTS = 5

/** What the operator sees before lifting a hold. Null when the order does not exist. */
export async function readHold(orderId: string): Promise<HoldView | null> {
  const order = await db.order.findUnique({
    where: { id: orderId },
    select: { id: true, state: true, holdAt: true, holdCode: true },
  })
  if (!order) return null
  const alerts = await db.auditLog.findMany({
    where: { action: ALERT, entityType: "Order", entityId: orderId },
    orderBy: { createdAt: "desc" },
    take: LATEST_ALERTS,
    select: { createdAt: true, errorCode: true, metadata: true },
  })
  return {
    orderId: order.id,
    state: order.state,
    holdAt: order.holdAt,
    holdCode: order.holdCode,
    alerts: alerts.map(({ createdAt, errorCode, metadata }) => ({
      createdAt,
      code: errorCode,
      txHash: txHashOf(metadata),
    })),
  }
}

function txHashOf(metadata: Prisma.JsonValue): string | null {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
    return null
  }
  const { txHash } = metadata
  return typeof txHash === "string" ? txHash : null
}

/** The reason as it is stored, or why it cannot be. */
export function liftReasonOf(
  raw: string
): { reason: string } | { problem: string } {
  const reason = toPlainText(raw)
  const problem = findTextProblem(reason, { min: 1, max: MAX_LIFT_REASON })
  return problem ? { problem } : { reason }
}

export type LiftResult =
  | { readonly lifted: true; readonly holdCode: string | null }
  | { readonly lifted: false }

/**
 * T047a (`OD-B20`): clears the hold and writes a `HOLD_LIFTED` audit row, together, under the lock
 * of the order. Never sets a state: the normal rules and time limits apply again. No hold, or a
 * second lift, changes nothing.
 */
export async function liftHold(
  orderId: string,
  { reason: raw, requestId }: { reason: string; requestId: string }
): Promise<LiftResult> {
  const checked = liftReasonOf(raw)
  if ("problem" in checked) {
    throw new ApiError(400, "INVALID_REASON", checked.problem)
  }
  const result = await db.$transaction(async (tx): Promise<LiftResult> => {
    const order = await lockOrder(tx, orderId)
    if (!order) {
      throw new ApiError(404, "ORDER_NOT_FOUND", "This order does not exist")
    }
    if (order.holdAt === null) return { lifted: false }

    await clearHold(tx, orderId)
    await writeAuditLog(
      {
        requestId,
        action: LIFTED,
        entityType: "Order",
        entityId: orderId,
        actor: { role: "platform", id: null },
        outcome: "SUCCESS",
        errorCode: null,
        metadata: {
          reason: checked.reason,
          holdCode: order.holdCode,
          holdAt: order.holdAt.toISOString(),
        },
      },
      tx
    )
    return { lifted: true, holdCode: order.holdCode }
  })
  if (result.lifted) {
    createLogger({ requestId, action: "integrity.hold_lifted" }).info(
      "integrity.hold_lifted",
      { orderId, holdCode: result.holdCode }
    )
  }
  return result
}
