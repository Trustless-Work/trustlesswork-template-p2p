import type { NextRequest } from "next/server"

import { parseBody } from "@/lib/api/parse-body"
import { assertSameOrigin } from "@/lib/api/same-origin"
import { withRequest } from "@/lib/api/with-request"
import { requireSession } from "@/lib/auth/session"
import { toUserResponse } from "@/lib/auth/user-response"
import { db } from "@/lib/db"
import { displayNameSchema } from "@/lib/schemas/display-name.schema"
import { buyerPausedUntil } from "@/server/orders"

type Context = RouteContext<"/api/me">

/** The user of the session and, for the accept page, the end of their buyer pause (OD-B24). */
export const GET = withRequest<Context, NextRequest>(
  { action: "user.read", entityType: "User" },
  async (request) => {
    const session = await requireSession(request)
    const pausedUntil = await buyerPausedUntil(session.userId, new Date())
    return Response.json({
      ...toUserResponse(session),
      buyerPausedUntil: pausedUntil?.toISOString() ?? null,
    })
  }
)

export const PATCH = withRequest<Context, NextRequest>(
  { action: "user.update", entityType: "User" },
  async (request, _context, { audit }) => {
    assertSameOrigin(request)
    const session = await requireSession(request)
    audit.setActor({ role: null, id: session.userId })
    audit.setEntity(session.userId)

    const { displayName } = await parseBody(request, displayNameSchema)
    await db.user.update({
      where: { id: session.userId },
      data: { displayName },
    })

    return Response.json(toUserResponse({ ...session, displayName }))
  }
)
