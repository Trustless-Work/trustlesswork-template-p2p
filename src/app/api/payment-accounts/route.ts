import type { NextRequest } from "next/server"

import { parseBody } from "@/lib/api/parse-body"
import { assertSameOrigin } from "@/lib/api/same-origin"
import { withRequest } from "@/lib/api/with-request"
import { requireSession } from "@/lib/auth/session"
import { paymentAccountSchema } from "@/lib/schemas/payment-account.schema"
import {
  createPaymentAccount,
  listPaymentAccounts,
} from "@/server/payment-accounts"

type Context = RouteContext<"/api/payment-accounts">

const entityType = "PaymentAccount"

export const GET = withRequest<Context, NextRequest>(
  { action: "paymentAccount.list", entityType },
  async (request) => {
    const { userId } = await requireSession(request)
    return Response.json({ accounts: await listPaymentAccounts(userId) })
  }
)

export const POST = withRequest<Context, NextRequest>(
  { action: "paymentAccount.create", entityType },
  async (request, _context, { audit }) => {
    assertSameOrigin(request)
    const { userId } = await requireSession(request)
    audit.setActor({ role: null, id: userId })

    const account = await createPaymentAccount(
      userId,
      await parseBody(request, paymentAccountSchema)
    )
    audit.setEntity(account.id)

    return Response.json(account, { status: 201 })
  }
)
