import type { NextRequest } from "next/server"

import { parseBody } from "@/lib/api/parse-body"
import { assertSameOrigin } from "@/lib/api/same-origin"
import { withRequest } from "@/lib/api/with-request"
import { requireSession } from "@/lib/auth/session"
import { toUserResponse } from "@/lib/auth/user-response"
import { db } from "@/lib/db"
import { displayNameSchema } from "@/lib/schemas/display-name.schema"

type Context = RouteContext<"/api/me">

export const GET = withRequest<Context, NextRequest>(
  { action: "user.read", entityType: "User" },
  async (request) =>
    Response.json(toUserResponse(await requireSession(request)))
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
