import { NextResponse, type NextRequest } from "next/server"

import { assertSameOrigin } from "@/lib/api/same-origin"
import { withRequest } from "@/lib/api/with-request"
import { findSession, revokeSession } from "@/lib/auth/session"
import { clearSessionCookie, SESSION_COOKIE } from "@/lib/auth/session-cookie"

/** Public: without a session there is nothing to revoke, and signing out still succeeds. */
export const POST = withRequest(
  { action: "auth.logout", entityType: "Session" },
  async (
    request: NextRequest,
    _context: RouteContext<"/api/auth/logout">,
    { audit }
  ) => {
    assertSameOrigin(request)

    const session = await findSession(
      request.cookies.get(SESSION_COOKIE)?.value
    )
    if (session) {
      await revokeSession(session.id)
      audit.setEntity(session.id)
      audit.addMetadata({ userId: session.userId })
    }

    const response = new NextResponse(null, { status: 204 })
    clearSessionCookie(response)
    return response
  }
)
