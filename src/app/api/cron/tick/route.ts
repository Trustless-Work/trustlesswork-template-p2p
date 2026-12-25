import { createHash, timingSafeEqual } from "node:crypto"

import { serverEnv } from "@/lib/env/server"
import { withRequest } from "@/lib/api/with-request"
import { runTick } from "@/server/scheduler"

/** Never cached or prerendered: every call is one run. */
export const dynamic = "force-dynamic"

const BEARER = "Bearer "

const digest = (value: string) => createHash("sha256").update(value).digest()

/**
 * `Authorization: Bearer <CRON_SECRET>`, compared in constant time on SHA-256 digests, so the
 * lengths always match (contracts/webhooks-api.md). Without a configured secret, nobody passes.
 */
function isAuthorized(header: string | null, secret: string | undefined) {
  if (!secret || !header?.startsWith(BEARER)) return false
  return timingSafeEqual(digest(header.slice(BEARER.length)), digest(secret))
}

/**
 * The scheduler (F-13 #58). Called every minute by the host's cron, or by `pnpm jobs:dev`. No
 * session: the shared secret is the authentication. A refusal has no body and says nothing.
 */
export const GET = withRequest(
  { action: "cron.tick", entityType: "Order", audit: false },
  async (
    request,
    _context: RouteContext<"/api/cron/tick">,
    { requestId, log }
  ) => {
    if (
      !isAuthorized(request.headers.get("authorization"), serverEnv.cron.secret)
    ) {
      log.warn("cron.refused", {})
      return new Response(null, { status: 401 })
    }
    return Response.json(await runTick({ requestId }))
  }
)
