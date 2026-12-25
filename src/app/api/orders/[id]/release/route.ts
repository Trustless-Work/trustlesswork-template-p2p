import type { NextRequest } from "next/server"

import { assertSameOrigin } from "@/lib/api/same-origin"
import { withRequest } from "@/lib/api/with-request"
import { requireSession } from "@/lib/auth/session"
import { toOrderId } from "@/server/orders"
import { prepareRelease } from "@/server/release"

/** The seller's *Confirm and release* to sign (contract §3): new, or the one still waiting. */
export const POST = withRequest<
  RouteContext<"/api/orders/[id]/release">,
  NextRequest
>(
  { action: "release.prepare", entityType: "Order" },
  async (request, { params }, { audit, requestId }) => {
    assertSameOrigin(request)
    const session = await requireSession(request)
    audit.setActor({ role: null, id: session.userId })
    const orderId = toOrderId((await params).id)
    audit.setEntity(orderId)

    const transaction = await prepareRelease(session, orderId, { requestId })
    audit.addMetadata({
      escrowTransactionId: transaction.id,
      txHash: transaction.txHash,
    })
    return Response.json(transaction, {
      headers: { "Cache-Control": "no-store" },
    })
  }
)
