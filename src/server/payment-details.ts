import "server-only"

import type { OrderState } from "@/domain/order"
import { roleIn } from "@/domain/order-state-machine"
import { canBuyerSeeDetails, paymentReference } from "@/domain/payment-details"
import { findPaymentMethod } from "@/domain/payment-method"
import type { Order } from "@/generated/prisma/client"
import { toDecimalAmount } from "@/helpers/decimal.helper"
import { ApiError } from "@/lib/api/api-error"
import { writeAuditLog } from "@/lib/api/audit-log"
import type { AuthSession } from "@/lib/auth/session"
import { db } from "@/lib/db"
import type { DecimalAmount } from "@/types"

import { openOrderDetails } from "./payment-accounts"

/** The audit action of the buyer's first view (data-model §3). */
export const REVEAL = "payment_details.reveal"

/** Where and how much the buyer pays (contract §1). Nothing else of the order. */
export interface PaymentDetailsView {
  readonly methodCode: string
  readonly methodLabel: string
  readonly fields: readonly { readonly label: string; readonly value: string }[]
  readonly fiatAmount: DecimalAmount
  readonly fiatCurrency: string
  readonly reference: string
  readonly paymentDeadlineAt: string | null
}

interface Options {
  readonly requestId: string
}

const notFound = () =>
  new ApiError(404, "ORDER_NOT_FOUND", "This order does not exist")

const notNow = () =>
  new ApiError(
    409,
    "ORDER_STATE_NOT_ALLOWED",
    "The payment details are not available in this state of the order"
  )

/**
 * Under the order lock, so that two tabs write one entry, and with the state read again there: the
 * buyer only sees what the state allows when the entry is written.
 */
async function recordReveal(
  orderId: string,
  buyerId: string,
  { requestId }: Options
): Promise<void> {
  await db.$transaction(async (tx) => {
    const [row] = await tx.$queryRaw<{ state: OrderState }[]>`
      SELECT "state" FROM "Order" WHERE "id" = ${orderId}::uuid FOR UPDATE`
    if (!row || !canBuyerSeeDetails(row.state)) throw notNow()

    const seen = await tx.auditLog.findFirst({
      where: {
        action: REVEAL,
        entityType: "Order",
        entityId: orderId,
        actorId: buyerId,
      },
      select: { id: true },
    })
    if (seen) return

    await writeAuditLog(
      {
        requestId,
        action: REVEAL,
        entityType: "Order",
        entityId: orderId,
        actor: { role: "buyer", id: buyerId },
        outcome: "SUCCESS",
        errorCode: null,
        metadata: { orderId },
      },
      tx
    )
  })
}

function toView(order: Order): PaymentDetailsView {
  const method = findPaymentMethod(order.paymentMethodCode)
  if (!method) throw new Error("A stored payment method left the catalog")
  const details = openOrderDetails(order)

  return {
    methodCode: method.code,
    methodLabel: method.name,
    fields: method.fields.map(({ name, label }) => ({
      label,
      value: details[name] ?? "",
    })),
    fiatAmount: toDecimalAmount(order.fiatAmount),
    fiatCurrency: order.fiatCurrency,
    reference: paymentReference(order.id),
    paymentDeadlineAt: order.paymentDeadlineAt?.toISOString() ?? null,
  }
}

/**
 * The frozen payment details of the order (BR-07). The buyer only in `DETAILS_STATES` (OD-B09,
 * OD-B21); the seller in every state but `CREATED` (FR-002), as the account the buyer received.
 * Nobody sees them before the deposit. Anyone else, the arbiter included,
 * gets the same 404 as for an order that does not exist. A hold does not stop it: it is a read.
 */
export async function getPaymentDetails(
  { userId }: AuthSession,
  orderId: string,
  options: Options
): Promise<PaymentDetailsView> {
  const order = await db.order.findUnique({ where: { id: orderId } })
  const role = order && roleIn(order, userId)
  if (!order || !role) throw notFound()

  if (order.state === "CREATED") throw notNow()
  if (role === "buyer" && !canBuyerSeeDetails(order.state)) throw notNow()
  // Opened first: a reveal is recorded only when the details can be returned.
  const view = toView(order)
  if (role === "buyer") await recordReveal(order.id, userId, options)
  return view
}
