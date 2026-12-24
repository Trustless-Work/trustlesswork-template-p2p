import { http } from "@/lib/http"

import {
  type EscrowPanel,
  escrowPanelSchema,
} from "../schemas/escrow-panel.schema"

export async function readEscrowPanel(
  orderId: string,
  signal?: AbortSignal
): Promise<EscrowPanel> {
  const path = `/api/orders/${encodeURIComponent(orderId)}/escrow`
  return escrowPanelSchema.parse(await http.get(path, { signal }))
}
