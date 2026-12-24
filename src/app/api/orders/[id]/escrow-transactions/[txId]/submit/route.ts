import type { NextRequest } from "next/server"

import { parseBody } from "@/lib/api/parse-body"
import { assertSameOrigin } from "@/lib/api/same-origin"
import { withRequest } from "@/lib/api/with-request"
import { requireSession } from "@/lib/auth/session"
import { signedTransactionSchema } from "@/lib/schemas/signed-transaction.schema"
import { submitEscrowTransaction } from "@/server/escrow-transactions"
import { toOrderId } from "@/server/orders"

/** Relays the transaction that its signer signed. The answer never moves the order. */
export const POST = withRequest<
  RouteContext<"/api/orders/[id]/escrow-transactions/[txId]/submit">,
  NextRequest
>(
  { action: "escrow_tx.submit", entityType: "EscrowTransaction" },
  async (request, { params }, { audit, requestId }) => {
    assertSameOrigin(request)
    const session = await requireSession(request)
    audit.setActor({ role: null, id: session.userId })
    const { id, txId } = await params
    const orderId = toOrderId(id)
    const transactionId = toOrderId(txId)
    audit.setEntity(transactionId)
    audit.addMetadata({ orderId })

    const { signedXdr } = await parseBody(request, signedTransactionSchema)
    const result = await submitEscrowTransaction(
      session,
      orderId,
      transactionId,
      signedXdr,
      { requestId }
    )
    const { transaction } = result
    audit.addMetadata({
      txHash: transaction.txHash,
      status: transaction.status,
    })

    switch (result.outcome) {
      case "accepted":
        return Response.json(transaction, { status: 202 })
      case "rate_limited":
        return Response.json(
          {
            code: "RATE_LIMITED",
            message:
              "Trustless Work is busy. Send the same approval again; no new approval is needed",
            requestId,
            retryAfterSeconds: result.retryAfterSeconds,
            transaction,
          },
          {
            status: 429,
            headers: { "Retry-After": String(result.retryAfterSeconds) },
          }
        )
    }
  }
)
