import type { NextRequest } from "next/server"

import { parseBody } from "@/lib/api/parse-body"
import { assertSameOrigin } from "@/lib/api/same-origin"
import { withRequest } from "@/lib/api/with-request"
import { requireSession } from "@/lib/auth/session"
import { paymentAccountChangesSchema } from "@/lib/schemas/payment-account.schema"
import {
  findPaymentAccount,
  toPaymentAccountId,
  updatePaymentAccount,
} from "@/server/payment-accounts"

type Context = RouteContext<"/api/payment-accounts/[id]">

const entityType = "PaymentAccount"

/** The only answer with full details, for their owner to edit them. */
export const GET = withRequest<Context, NextRequest>(
  { action: "paymentAccount.read", entityType },
  async (request, { params }) => {
    const { userId } = await requireSession(request)
    const id = toPaymentAccountId((await params).id)
    const { summary, details } = await findPaymentAccount(userId, id)

    return Response.json(
      { ...summary, details },
      { headers: { "Cache-Control": "no-store" } }
    )
  }
)

export const PATCH = withRequest<Context, NextRequest>(
  { action: "paymentAccount.update", entityType },
  async (request, { params }, { audit }) => {
    assertSameOrigin(request)
    const { userId } = await requireSession(request)
    audit.setActor({ role: null, id: userId })
    const id = toPaymentAccountId((await params).id)
    audit.setEntity(id)

    const { method } = await findPaymentAccount(userId, id)
    const changes = await parseBody(
      request,
      paymentAccountChangesSchema(method)
    )

    return Response.json(await updatePaymentAccount(userId, id, changes))
  }
)
