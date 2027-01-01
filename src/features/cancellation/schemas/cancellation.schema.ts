import { z } from "zod"

import { ORDER_STATES } from "@/domain/order"
import { isDecimalAmount } from "@/types"

/** `specs/012-cancellation-time-limits/contracts/cancellation-api.md`. */
const amount = z.string().refine(isDecimalAmount)

/** What this feature needs of the order the room keeps in `orderQueryKeys.detail` (contract §4). */
export const cancellationOrderSchema = z.object({
  id: z.string(),
  role: z.enum(["buyer", "seller", "arbiter"]),
  state: z.enum(ORDER_STATES),
  assetCode: z.string(),
  assetAmount: amount,
  protocolFeePercent: z.string(),
  platformFeePercent: z.string(),
  /** The server's estimate on the order amount, rounded as the escrow does (BR-02). */
  protocolFee: amount,
  platformFee: amount,
  estimatedNetAmount: amount,
  deadlineAt: z.string().nullable(),
  isHeld: z.boolean(),
  isSettling: z.boolean(),
  actions: z.array(z.string()),
  inFlight: z.object({ action: z.string() }).nullable(),
  history: z.array(z.object({ toState: z.enum(ORDER_STATES) })),
  /** Added by the room when it reads the order: how far the server's clock is from this one. */
  clockOffset: z.number(),
})

/** §1. */
export const cancelResultSchema = z.object({
  state: z.enum(ORDER_STATES),
  isSettling: z.boolean(),
})

export type CancellationOrder = z.infer<typeof cancellationOrderSchema>
export type CancelResult = z.infer<typeof cancelResultSchema>
