import "server-only"

import { ORDER_STATES } from "@/domain/order"
import { isFinalState } from "@/domain/order-state-machine"
import type { Prisma } from "@/generated/prisma/client"
import { db } from "@/lib/db"

import { advanceSettlement, type SettlementOutcome } from "./settlement"

const FINAL = ORDER_STATES.filter(isFinalState)

/**
 * F-06, the scheduler's limits queue (`TickOperations.dueLimits`). #77's part: the orders whose
 * settlement is accepted and not finished (intent set, not held, not final), by id after `after`,
 * wrapping around. Without the platform keys only those with no escrow (nothing to sign);
 * `needKeys` counts the others. #78 adds the orders past their state's deadline.
 */
export async function dueLimits(
  _now: Date,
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
  const settling: Prisma.OrderWhereInput = {
    settlementIntent: { not: null },
    holdAt: null,
    state: { notIn: FINAL },
  }
  const startable: Prisma.OrderWhereInput = hasKeys
    ? settling
    : { ...settling, escrow: { is: null } }
  const page = (where: Prisma.OrderWhereInput, count: number) =>
    count <= 0
      ? Promise.resolve([])
      : db.order.findMany({
          where: { AND: [startable, where] },
          select: { id: true },
          orderBy: { id: "asc" },
          take: count,
        })
  const next = await page(after ? { id: { gt: after } } : {}, take)
  const wrapped = after
    ? await page({ id: { lte: after } }, take - next.length)
    : []
  const needKeys = hasKeys
    ? 0
    : await db.order.count({ where: { ...settling, escrow: { isNot: null } } })
  return { due: [...next, ...wrapped].map(({ id }) => id), needKeys }
}

/** One step of a due order. #78 adds the deadlines before the settlement. */
export function advanceLimit(
  orderId: string,
  options: { requestId: string; now: Date }
): Promise<SettlementOutcome> {
  return advanceSettlement(orderId, options)
}
