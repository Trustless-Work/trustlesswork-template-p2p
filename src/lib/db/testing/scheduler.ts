import { ORDER_STATES } from "@/domain/order"
import { isFinalState } from "@/domain/order-state-machine"
import { db } from "@/lib/db"

const FINAL = ORDER_STATES.filter(isFinalState)
const LONG_AGO = 30 * 24 * 3600_000

/**
 * The db test files share one database, so the scheduler would also find the work of earlier
 * files. This leaves none of it due: no open order, no order closed this week, no open
 * transaction and no event to retry.
 */
export async function parkOpenWork(): Promise<void> {
  const longAgo = new Date(Date.now() - LONG_AGO)
  await db.order.updateMany({
    where: { state: { notIn: FINAL } },
    data: { state: "CANCELLED", closedAt: longAgo },
  })
  await db.order.updateMany({
    where: { closedAt: { gt: longAgo } },
    data: { closedAt: longAgo },
  })
  await db.escrowTransaction.updateMany({
    where: { status: { in: ["BUILT", "SUBMITTED"] } },
    data: { status: "FAILED", failedAt: new Date() },
  })
  await db.webhookEvent.updateMany({
    where: { status: { in: ["RECEIVED", "FAILED"] } },
    data: { status: "IGNORED" },
  })
}
