import type { NextRequest } from "next/server"

import { assertSameOrigin } from "@/lib/api/same-origin"
import { withRequest } from "@/lib/api/with-request"
import { requireSession } from "@/lib/auth/session"
import {
  confirmEscrowTransaction,
  findOwnTransaction,
} from "@/server/escrow-transactions"
import { toOrderId } from "@/server/orders"

/** Resolves the transaction by its hash. An unreachable network answers the current status. */
export const POST = withRequest<
  RouteContext<"/api/orders/[id]/escrow-transactions/[txId]/confirm">,
  NextRequest
>(
  { action: "escrow_tx.confirm", entityType: "EscrowTransaction" },
  async (request, { params }, { audit, requestId }) => {
    assertSameOrigin(request)
    const session = await requireSession(request)
    audit.setActor({ role: null, id: session.userId })
    const { id, txId } = await params
    const orderId = toOrderId(id)
    const transactionId = toOrderId(txId)
    audit.setEntity(transactionId)
    audit.addMetadata({ orderId })

    // The function takes no session: the person is checked here.
    await findOwnTransaction(session, orderId, transactionId)
    const transaction = await confirmEscrowTransaction(transactionId, {
      requestId,
    })
    audit.addMetadata({
      txHash: transaction.txHash,
      status: transaction.status,
    })

    return Response.json(transaction)
  }
)
