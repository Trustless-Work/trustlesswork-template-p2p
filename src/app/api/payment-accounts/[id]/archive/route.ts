import type { NextRequest } from "next/server"

import { assertSameOrigin } from "@/lib/api/same-origin"
import { withRequest } from "@/lib/api/with-request"
import { requireSession } from "@/lib/auth/session"
import {
  archivePaymentAccount,
  toPaymentAccountId,
} from "@/server/payment-accounts"

export const POST = withRequest<
  RouteContext<"/api/payment-accounts/[id]/archive">,
  NextRequest
>(
  { action: "paymentAccount.archive", entityType: "PaymentAccount" },
  async (request, { params }, { audit }) => {
    assertSameOrigin(request)
    const { userId } = await requireSession(request)
    audit.setActor({ role: null, id: userId })
    const id = toPaymentAccountId((await params).id)
    audit.setEntity(id)

    await archivePaymentAccount(userId, id)
    return new Response(null, { status: 204 })
  }
)
