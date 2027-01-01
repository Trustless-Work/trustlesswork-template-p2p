import "server-only"

import { checkTransition, type OrderActor } from "@/domain/order-state-machine"
import type { Order } from "@/generated/prisma/client"
import type { SettlementIntent } from "@/generated/prisma/enums"
import { ApiError } from "@/lib/api/api-error"
import { db } from "@/lib/db"
import { createLogger } from "@/lib/logger"

import { onHoldError, transitionError } from "./order-transitions"

/** The four ways an order is cancelled with funds that may have to go back (FR-011). */
export type SettlementAction = SettlementIntent

/** The buyer's declaration that they sent no money (BR-10), as the request carried it. */
export interface Declaration {
  /** The version of the text the buyer ticked, checked by the caller (`v1`, FR-031). */
  readonly textVersion: string
}

export interface AcceptSettlementOptions {
  readonly requestId: string
  /** Only for `BUYER_CANCELLATION`; ignored for the others. */
  readonly declaration?: Declaration | null
  /** When it was asked: what the deadline is checked against (FR-028). */
  readonly now?: Date
}

export interface AcceptedSettlement {
  readonly order: Order
  /** False when this same settlement was already accepted: the same answer again (FR-011). */
  readonly isNew: boolean
}

/**
 * Accepts a cancellation or a timeout that may return funds (#75, #76, #78), under the lock of the
 * order and in one database transaction: the order's rule (`checkTransition`, with its deadline and
 * the declaration), the hold, no transaction in flight, then `settlementIntent`, `settlementIntentAt`
 * and, for the buyer, the `CancellationDeclaration` (FR-003). From then on only the intent's own move
 * passes (FR-011). The same action again gives the same settlement; another one is refused
 * (`SETTLEMENT_PENDING`). The state does not change here: `moveOrder` does it once the funds are
 * back, or at once when there are none.
 */
export async function acceptSettlement(
  orderId: string,
  action: SettlementAction,
  actor: OrderActor,
  { requestId, declaration = null, now = new Date() }: AcceptSettlementOptions
): Promise<AcceptedSettlement> {
  const log = createLogger({ requestId, action: "settlement.accept" })
  const buyerDeclaration =
    action === "BUYER_CANCELLATION" && actor.role === "buyer"
      ? declaration
      : null

  const accepted = await db.$transaction(async (tx) => {
    // The same lock as `storeBuilt` and `claimAndSend`: a deposit or a notice cannot slip between.
    await tx.$queryRaw`SELECT 1 FROM "Order" WHERE "id" = ${orderId}::uuid FOR UPDATE`
    const order = await tx.order.findUnique({ where: { id: orderId } })
    if (!order) {
      throw new ApiError(404, "ORDER_NOT_FOUND", "This order does not exist")
    }
    if (order.holdAt) throw onHoldError()

    const result = checkTransition(order, {
      action,
      actor,
      at: now,
      hasDeclaration: buyerDeclaration !== null,
    })
    if ("problem" in result) throw transitionError(result.problem)
    if (order.settlementIntent === action) return { order, isNew: false }

    const inFlight = await tx.escrowTransaction.findFirst({
      where: { orderId, status: "SUBMITTED" },
      select: { id: true },
    })
    if (inFlight) {
      throw new ApiError(
        409,
        "TRANSACTION_IN_FLIGHT",
        "A transaction of this order is being confirmed"
      )
    }

    const updated = await tx.order.update({
      where: { id: orderId },
      data: { settlementIntent: action, settlementIntentAt: now },
    })
    if (buyerDeclaration !== null && actor.role === "buyer") {
      await tx.cancellationDeclaration.create({
        data: {
          orderId,
          buyerId: actor.userId,
          textVersion: buyerDeclaration.textVersion,
          declaredAt: now,
        },
      })
    }
    return { order: updated, isNew: true }
  })

  log.info("settlement.accepted", {
    orderId,
    intent: action,
    isNew: accepted.isNew,
  })
  return accepted
}
