import type { NextRequest } from "next/server"

import { withRequest } from "@/lib/api/with-request"
import { requireSession } from "@/lib/auth/session"
import { toOrderId } from "@/server/orders"
import { getPaymentDetails } from "@/server/payment-details"

/** Where the buyer pays, and the account the seller is paid in (contract §1). Never cached. */
export const GET = withRequest<
  RouteContext<"/api/orders/[id]/payment-details">,
  NextRequest
>(
  { action: "paymentDetails.read", entityType: "Order" },
  async (request, { params }, { requestId }) => {
    const session = await requireSession(request)
    const id = toOrderId((await params).id)

    return Response.json(
      await getPaymentDetails(session, id, { requestId }),
      { headers: { "Cache-Control": "no-store" } }
    )
  }
)
