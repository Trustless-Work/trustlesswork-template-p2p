import type { NextRequest } from "next/server"

import { withRequest } from "@/lib/api/with-request"
import { requireSession } from "@/lib/auth/session"
import { findOrder, toOrderId } from "@/server/orders"

export const GET = withRequest<RouteContext<"/api/orders/[id]">, NextRequest>(
  { action: "order.read", entityType: "Order" },
  async (request, { params }) => {
    const session = await requireSession(request)
    const id = toOrderId((await params).id)

    return Response.json(await findOrder(session, id))
  }
)
