import type { NextRequest } from "next/server"

import { assertSameOrigin } from "@/lib/api/same-origin"
import { withRequest } from "@/lib/api/with-request"
import { requireSession } from "@/lib/auth/session"
import { listMessages, postMessage } from "@/server/chat"
import { toOrderId } from "@/server/orders"

const NO_STORE = { "Cache-Control": "no-store" }

/** A page of the order's chat: the latest, `?before=` an older one, `?after=` the new ones. */
export const GET = withRequest<
  RouteContext<"/api/orders/[id]/messages">,
  NextRequest
>({ action: "chat.list", entityType: "Order" }, async (request, { params }) => {
  const session = await requireSession(request)
  const id = toOrderId((await params).id)

  return Response.json(await listMessages(session, id, request), {
    headers: NO_STORE,
  })
})

/** One text message by a party. Its text is never logged or audited (FR-027). */
export const POST = withRequest<
  RouteContext<"/api/orders/[id]/messages">,
  NextRequest
>(
  { action: "chat.post", entityType: "ChatMessage" },
  async (request, { params }, { audit, requestId }) => {
    assertSameOrigin(request)
    const session = await requireSession(request)
    audit.setActor({ role: null, id: session.userId })
    const id = toOrderId((await params).id)

    const result = await postMessage(session, id, request, { audit })
    switch (result.outcome) {
      case "posted":
        return Response.json(result.message, { status: 201, headers: NO_STORE })
      case "rate_limited": {
        const seconds = result.retryAfterSeconds
        return Response.json(
          {
            code: "CHAT_RATE_LIMITED",
            message: `You sent many messages in a minute. Try again in ${seconds} s`,
            requestId,
            retryAfterSeconds: seconds,
          },
          {
            status: 429,
            headers: { ...NO_STORE, "Retry-After": String(seconds) },
          }
        )
      }
    }
  }
)
