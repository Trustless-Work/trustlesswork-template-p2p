import type { NextRequest } from "next/server"

import { assertSameOrigin } from "@/lib/api/same-origin"
import { withRequest } from "@/lib/api/with-request"
import { requireSession } from "@/lib/auth/session"
import { getDepositStatus, prepareDeposit } from "@/server/deposit"
import { toOrderId } from "@/server/orders"

/** Where the deposit of the order stands, for its buyer and seller. */
export const GET = withRequest<
  RouteContext<"/api/orders/[id]/deposit">,
  NextRequest
>(
  { action: "deposit.read", entityType: "Order" },
  async (request, { params }, { requestId }) => {
    const session = await requireSession(request)
    const { id } = await params
    return Response.json(
      await getDepositStatus(session, toOrderId(id), { requestId })
    )
  }
)

/** The next transaction of the seller's deposit, new or the one still waiting for a signature. */
export const POST = withRequest<
  RouteContext<"/api/orders/[id]/deposit">,
  NextRequest
>(
  { action: "deposit.prepare", entityType: "Order" },
  async (request, { params }, { audit, requestId }) => {
    assertSameOrigin(request)
    const session = await requireSession(request)
    audit.setActor({ role: null, id: session.userId })
    const { id } = await params
    const orderId = toOrderId(id)
    audit.setEntity(orderId)

    const result = await prepareDeposit(session, orderId, { requestId })
    if (result.outcome === "not_ready") {
      audit.addMetadata({ problems: result.problems })
      return Response.json(
        {
          code: "WALLET_NOT_READY",
          message: "The seller's wallet is not ready for this deposit",
          requestId,
          problems: result.problems,
        },
        { status: 409 }
      )
    }

    const { transaction } = result
    audit.addMetadata({
      escrowTransactionId: transaction.id,
      action: transaction.action,
      txHash: transaction.txHash,
    })
    return Response.json(transaction)
  }
)
