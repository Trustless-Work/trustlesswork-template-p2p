import type { NextRequest } from "next/server"

import { assertSameOrigin } from "@/lib/api/same-origin"
import { withRequest } from "@/lib/api/with-request"
import { requireSession } from "@/lib/auth/session"
import { cancelOrder } from "@/server/cancellation"
import { toOrderId } from "@/server/orders"

/**
 * Cancels the order (contract §1): `200` when it is cancelled now, `202` while funds may still return
 * and the scheduler finishes it. The declaration is read only from the body.
 */
export const POST = withRequest<
  RouteContext<"/api/orders/[id]/cancel">,
  NextRequest
>(
  { action: "order.cancel", entityType: "Order" },
  async (request, { params }, { audit, requestId }) => {
    assertSameOrigin(request)
    const session = await requireSession(request)
    audit.setActor({ role: null, id: session.userId })
    const orderId = toOrderId((await params).id)
    audit.setEntity(orderId)

    const result = await cancelOrder(session, orderId, request, { requestId })
    audit.addMetadata({ state: result.state, isSettling: result.isSettling })
    return Response.json(result, {
      status: result.isSettling ? 202 : 200,
      headers: { "Cache-Control": "no-store" },
    })
  }
)
