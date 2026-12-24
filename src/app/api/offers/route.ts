import type { NextRequest } from "next/server"
import { z } from "zod"

import { OFFER_DIRECTIONS } from "@/domain/offer"
import { parseBody, parseQuery } from "@/lib/api/parse-body"
import { assertSameOrigin } from "@/lib/api/same-origin"
import { withRequest } from "@/lib/api/with-request"
import { requireSession } from "@/lib/auth/session"
import { cursorSchema } from "@/lib/schemas/cursor.schema"
import { marketFiltersSchema } from "@/lib/schemas/market-filters.schema"
import { offerSchema } from "@/lib/schemas/offer.schema"
import { listMarketOffers, publishOffer } from "@/server/offers"

type Context = RouteContext<"/api/offers">

const entityType = "Offer"

const marketQuerySchema = marketFiltersSchema.extend({
  direction: z.enum(OFFER_DIRECTIONS),
  cursor: cursorSchema,
})

/** The market. For any signed-in person. */
export const GET = withRequest<Context, NextRequest>(
  { action: "offer.list", entityType },
  async (request) => {
    const { userId } = await requireSession(request)
    const query = parseQuery(request, marketQuerySchema)

    return Response.json(await listMarketOffers(userId, query))
  }
)

export const POST = withRequest<Context, NextRequest>(
  { action: "offer.create", entityType },
  async (request, _context, { audit }) => {
    assertSameOrigin(request)
    const session = await requireSession(request)
    audit.setActor({ role: null, id: session.userId })

    const offer = await publishOffer(
      session,
      await parseBody(request, offerSchema)
    )
    audit.setEntity(offer.id)

    return Response.json(offer, { status: 201 })
  }
)
