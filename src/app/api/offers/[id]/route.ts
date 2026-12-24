import type { NextRequest } from "next/server"

import { withRequest } from "@/lib/api/with-request"
import { requireSession } from "@/lib/auth/session"
import { findOffer, toOfferId } from "@/server/offers"

/** For any signed-in person. There is no edit: withdraw and publish again. */
export const GET = withRequest<RouteContext<"/api/offers/[id]">, NextRequest>(
  { action: "offer.read", entityType: "Offer" },
  async (request, { params }) => {
    const { userId } = await requireSession(request)
    const id = toOfferId((await params).id)

    return Response.json(await findOffer(userId, id))
  }
)
