import type { NextRequest } from "next/server"

import { parseBody } from "@/lib/api/parse-body"
import { assertSameOrigin } from "@/lib/api/same-origin"
import { withRequest } from "@/lib/api/with-request"
import { requireSession } from "@/lib/auth/session"
import { newOrderSchema } from "@/lib/schemas/new-order.schema"
import { toOfferId } from "@/server/offers"
import { createOrder } from "@/server/orders"

/** Accepts the offer. */
export const POST = withRequest<
  RouteContext<"/api/offers/[id]/orders">,
  NextRequest
>(
  { action: "order.create", entityType: "Order" },
  async (request, { params }, { audit, requestId }) => {
    assertSameOrigin(request)
    const session = await requireSession(request)
    audit.setActor({ role: null, id: session.userId })
    const offerId = toOfferId((await params).id)
    audit.addMetadata({ offerId })

    const order = await createOrder(
      session,
      offerId,
      await parseBody(request, newOrderSchema),
      requestId
    )
    audit.setEntity(order.id)

    return Response.json(order, { status: 201 })
  }
)
