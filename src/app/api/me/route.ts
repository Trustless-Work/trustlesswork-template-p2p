import type { NextRequest } from "next/server"

import { withRequest } from "@/lib/api/with-request"
import { requireSession } from "@/lib/auth/session"
import { toUserResponse } from "@/lib/auth/user-response"

export const GET = withRequest<RouteContext<"/api/me">, NextRequest>(
  { action: "user.read", entityType: "User" },
  async (request) =>
    Response.json(toUserResponse(await requireSession(request)))
)
