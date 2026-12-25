import { z } from "zod"

import { ACTORS, ORDER_ROLES, ORDER_STATES } from "@/domain/order"
import { ORDER_ACTIONS } from "@/domain/order-state-machine"
import { isDecimalAmount } from "@/types"

const amount = z.string().refine(isDecimalAmount)
const trader = z.object({
  displayName: z.string().nullable(),
  shortAddress: z.string(),
})
/** The history has the roles of the database, in uppercase. */
const actorRole = z.string().toLowerCase().pipe(z.enum(ACTORS))

const conditions = z.object({
  id: z.string(),
  state: z.enum(ORDER_STATES),
  assetCode: z.string(),
  assetAmount: amount,
  fiatCurrency: z.string(),
  fiatAmount: amount,
  price: amount,
  paymentMethodCode: z.string(),
  createdAt: z.string(),
  deadlineAt: z.string().nullable(),
})

const orderSummarySchema = conditions.extend({
  role: z.enum(ORDER_ROLES),
  counterparty: trader,
  needsAction: z.boolean(),
})

export const orderPageSchema = z.object({
  orders: z.array(orderSummarySchema),
  nextCursor: z.string().nullable(),
  now: z.string(),
})

export const orderDetailSchema = conditions.extend({
  role: z.enum([...ORDER_ROLES, "arbiter"]),
  buyer: trader,
  seller: trader,
  paymentWindowMinutes: z.number(),
  protocolFeePercent: z.string(),
  platformFeePercent: z.string(),
  protocolFee: amount,
  platformFee: amount,
  estimatedNetAmount: amount,
  isSettling: z.boolean(),
  isHeld: z.boolean(),
  /** The caller's own notice or release on its way (payment-release-api.md §5). */
  inFlight: z
    .object({
      id: z.string(),
      action: z.enum(["MARK_PAID", "APPROVE_AND_RELEASE"]),
    })
    .nullable(),
  actions: z.array(z.enum(ORDER_ACTIONS)),
  history: z.array(
    z.object({
      sequence: z.number(),
      toState: z.enum(ORDER_STATES),
      actorRole,
      reason: z.enum(["OFFER_ACCEPTED", ...ORDER_ACTIONS]),
      createdAt: z.string(),
      txHash: z.string().nullable(),
    })
  ),
  now: z.string(),
})

export const createdOrderSchema = z.object({ id: z.string() })

/** How far the clock of the server is from the one of this device, in milliseconds. */
interface WithClock {
  readonly clockOffset: number
}

export type OrderSummary = z.infer<typeof orderSummarySchema> & WithClock
export type OrderDetail = z.infer<typeof orderDetailSchema> & WithClock
export interface OrderPage {
  readonly orders: readonly OrderSummary[]
  readonly nextCursor: string | null
}
