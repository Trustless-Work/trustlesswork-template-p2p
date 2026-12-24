import type { NextRequest } from "next/server"

import { assertSameOrigin } from "@/lib/api/same-origin"
import { withRequest } from "@/lib/api/with-request"
import { requireSession } from "@/lib/auth/session"
import { listEvidence, submitEvidence } from "@/server/evidence"
import { toOrderId } from "@/server/orders"

/** The evidence of the order. There is no way to edit or delete it (FR-016). */
export const GET = withRequest<
  RouteContext<"/api/orders/[id]/evidence">,
  NextRequest
>(
  { action: "evidence.list", entityType: "Order" },
  async (request, { params }, scope) => {
    const session = await requireSession(request)
    const id = toOrderId((await params).id)

    return Response.json(await listEvidence(session, id, scope))
  }
)

/** Adds one file, bank reference or note, in the context of `?context=`. */
export const POST = withRequest<
  RouteContext<"/api/orders/[id]/evidence">,
  NextRequest
>(
  { action: "evidence.submit", entityType: "Evidence" },
  async (request, { params }, scope) => {
    assertSameOrigin(request)
    const session = await requireSession(request)
    scope.audit.setActor({ role: null, id: session.userId })
    const id = toOrderId((await params).id)

    return Response.json(await submitEvidence(session, id, request, scope), {
      status: 201,
    })
  }
)
