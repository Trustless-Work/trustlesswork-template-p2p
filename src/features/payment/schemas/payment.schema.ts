import { z } from "zod"

import { ORDER_STATES } from "@/domain/order"
import { isDecimalAmount } from "@/types"

/** `specs/011-payment-release/contracts/payment-release-api.md`. */
const amount = z.string().refine(isDecimalAmount)

/** What the payment area needs of the order the room keeps in `orderQueryKeys.detail`. */
export const paymentOrderSchema = z.object({
  id: z.string(),
  role: z.enum(["buyer", "seller", "arbiter"]),
  state: z.enum(ORDER_STATES),
  assetCode: z.string(),
  assetAmount: amount,
  /** Until when the current step waits: the payment, then the confirmation. */
  deadlineAt: z.string().nullable(),
  isHeld: z.boolean(),
  isSettling: z.boolean(),
  actions: z.array(z.string()),
  /** The caller's own signature on its way (§5): the area follows it after a reload or in another tab. */
  inFlight: z
    .object({
      id: z.string(),
      action: z.enum(["MARK_PAID", "APPROVE_AND_RELEASE"]),
    })
    .nullable(),
  /** The last move of a cancelled order names its return transaction, if any (F-06). */
  history: z.array(
    z.object({ toState: z.string(), txHash: z.string().nullable() })
  ),
  /** Added by the room when it reads the order: how far the server's clock is from this one. */
  clockOffset: z.number(),
})

/** §1. Their values are never kept anywhere but in this answer. */
export const paymentDetailsSchema = z.object({
  methodCode: z.string(),
  methodLabel: z.string(),
  fields: z.array(z.object({ label: z.string(), value: z.string() })),
  fiatAmount: amount,
  fiatCurrency: z.string(),
  reference: z.string(),
  paymentDeadlineAt: z.string().nullable(),
})

export const SIGNED_ACTIONS = ["MARK_PAID", "APPROVE_AND_RELEASE"] as const
export type SignedAction = (typeof SIGNED_ACTIONS)[number]

/** §2 and §3. */
export const builtTransactionSchema = z.object({
  id: z.string(),
  action: z.enum(SIGNED_ACTIONS),
  unsignedXdr: z.string(),
  txHash: z.string(),
  expiresAt: z.string(),
})

/** The existing submit and confirm routes (custody-api.md). */
export const transactionStatusSchema = z.object({
  id: z.string(),
  action: z.string(),
  status: z.enum(["BUILT", "SUBMITTED", "CONFIRMED", "FAILED", "EXPIRED"]),
  txHash: z.string(),
  errorCode: z.string().nullable(),
  orderState: z.enum(ORDER_STATES),
})

/** §5: `result` of a completed order, from its money rows. */
export const tradeResultSchema = z.object({
  gross: amount.nullable(),
  protocolFee: amount.nullable(),
  platformFee: amount.nullable(),
  net: amount.nullable(),
  excessReturned: amount,
  transactions: z.array(z.object({ action: z.string(), txHash: z.string() })),
})

export const resultOrderSchema = z.object({
  protocolFeePercent: z.string(),
  platformFeePercent: z.string(),
  result: tradeResultSchema.nullable(),
})

export type PaymentOrder = z.infer<typeof paymentOrderSchema>
export type PaymentDetails = z.infer<typeof paymentDetailsSchema>
export type BuiltTransaction = z.infer<typeof builtTransactionSchema>
export type TransactionStatus = z.infer<typeof transactionStatusSchema>
export type TradeResult = z.infer<typeof tradeResultSchema>
export type ResultOrder = z.infer<typeof resultOrderSchema>
