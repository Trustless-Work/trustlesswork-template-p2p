import type { NextRequest } from "next/server"

import { withRequest } from "@/lib/api/with-request"
import { requireSession } from "@/lib/auth/session"
import { readEscrowPanel } from "@/server/escrow-panel"
import { toOrderId } from "@/server/orders"

export const GET = withRequest<
  RouteContext<"/api/orders/[id]/escrow">,
  NextRequest
>(
  { action: "escrow.read", entityType: "Escrow" },
  async (request, { params }) => {
    const session = await requireSession(request)
    const id = toOrderId((await params).id)

    return Response.json(await readEscrowPanel(session, id))
  }
)
