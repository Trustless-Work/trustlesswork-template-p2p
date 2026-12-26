"use client"

import { useCachedData } from "@/hooks/use-cached-data"
import { orderQueryKeys } from "@/lib/query-keys"

import {
  type PaymentOrder,
  paymentOrderSchema,
} from "../schemas/payment.schema"

/** What the room keeps, read only when it holds what this area needs. */
export function paymentOrderOf(order: unknown): PaymentOrder | null {
  const parsed = paymentOrderSchema.safeParse(order)
  return parsed.success ? parsed.data : null
}

/**
 * The order as the room already reads it. Only watches the cache, never asks the server: whoever
 * moves the order (this page, another tab, the server), the area follows it.
 */
export function usePaymentOrder(orderId: string) {
  return useCachedData(orderQueryKeys.detail(orderId), paymentOrderOf) ?? null
}
