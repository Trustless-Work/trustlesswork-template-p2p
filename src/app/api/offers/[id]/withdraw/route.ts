import type { NextRequest } from "next/server"

import { assertSameOrigin } from "@/lib/api/same-origin"
import { withRequest } from "@/lib/api/with-request"
import { requireSession } from "@/lib/auth/session"
import { toOfferId, withdrawOffer } from "@/server/offers"

export const POST = withRequest<
  RouteContext<"/api/offers/[id]/withdraw">,
  NextRequest
>(
  { action: "offer.withdraw", entityType: "Offer" },
  async (request, { params }, { audit }) => {
    assertSameOrigin(request)
    const { userId } = await requireSession(request)
    audit.setActor({ role: null, id: userId })
    const id = toOfferId((await params).id)
    audit.setEntity(id)

    await withdrawOffer(userId, id)
    return new Response(null, { status: 204 })
  }
)
