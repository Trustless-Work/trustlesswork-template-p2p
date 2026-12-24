import type { NextRequest } from "next/server"
import { z } from "zod"

import { parseQuery } from "@/lib/api/parse-body"
import { withRequest } from "@/lib/api/with-request"
import { requireSession } from "@/lib/auth/session"
import { cursorSchema } from "@/lib/schemas/cursor.schema"
import { listOwnOffers } from "@/server/offers"

const querySchema = z.object({ cursor: cursorSchema })

export const GET = withRequest<RouteContext<"/api/offers/mine">, NextRequest>(
  { action: "offer.listOwn", entityType: "Offer" },
  async (request) => {
    const { userId } = await requireSession(request)
    const { cursor } = parseQuery(request, querySchema)

    return Response.json(await listOwnOffers(userId, cursor))
  }
)
