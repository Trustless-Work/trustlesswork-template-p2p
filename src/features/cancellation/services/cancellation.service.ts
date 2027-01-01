import { DECLARATION_VERSION } from "@/domain/cancellation"
import { http } from "@/lib/http"

import {
  type CancelResult,
  cancelResultSchema,
} from "../schemas/cancellation.schema"

/**
 * `POST /api/orders/[id]/cancel` (contract §1). The buyer sends the declaration they ticked; the
 * seller sends an empty body.
 */
export async function cancelOrder(
  orderId: string,
  withDeclaration: boolean
): Promise<CancelResult> {
  const body = withDeclaration
    ? { declaration: { accepted: true, textVersion: DECLARATION_VERSION } }
    : {}
  const path = `/api/orders/${encodeURIComponent(orderId)}/cancel`
  return cancelResultSchema.parse(await http.post(path, body))
}
