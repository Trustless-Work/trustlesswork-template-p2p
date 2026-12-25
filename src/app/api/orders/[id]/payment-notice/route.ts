import type { NextRequest } from "next/server"

import { assertSameOrigin } from "@/lib/api/same-origin"
import { withRequest } from "@/lib/api/with-request"
import { requireSession } from "@/lib/auth/session"
import { toOrderId } from "@/server/orders"
import { preparePaymentNotice } from "@/server/payment-notice"

/** The buyer's *I have paid* to sign: new, or the one still waiting for a signature (contract §2). */
export const POST = withRequest<
  RouteContext<"/api/orders/[id]/payment-notice">,
  NextRequest
>(
  { action: "payment_notice.prepare", entityType: "Order" },
  async (request, { params }, { audit, requestId }) => {
    assertSameOrigin(request)
    const session = await requireSession(request)
    audit.setActor({ role: null, id: session.userId })
    const orderId = toOrderId((await params).id)
    audit.setEntity(orderId)

    const transaction = await preparePaymentNotice(session, orderId, {
      requestId,
    })
    audit.addMetadata({
      escrowTransactionId: transaction.id,
      action: transaction.action,
      txHash: transaction.txHash,
    })
    return Response.json(transaction, {
      headers: { "Cache-Control": "no-store" },
    })
  }
)
