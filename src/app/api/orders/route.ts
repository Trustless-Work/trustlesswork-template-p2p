import type { NextRequest } from "next/server"
import { z } from "zod"

import { parseQuery } from "@/lib/api/parse-body"
import { withRequest } from "@/lib/api/with-request"
import { requireSession } from "@/lib/auth/session"
import { cursorSchema } from "@/lib/schemas/cursor.schema"
import { orderFiltersSchema } from "@/lib/schemas/order-filters.schema"
import { listOrders } from "@/server/orders"

const orderQuerySchema = orderFiltersSchema.extend({
  needsAction: z
    .enum(["true", "false"])
    .transform((value) => value === "true")
    .optional(),
  cursor: cursorSchema,
})

/** The orders of the session. */
export const GET = withRequest<RouteContext<"/api/orders">, NextRequest>(
  { action: "order.list", entityType: "Order" },
  async (request) => {
    const { userId } = await requireSession(request)
    const query = parseQuery(request, orderQuerySchema)

    return Response.json(await listOrders(userId, query))
  }
)
