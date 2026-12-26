"use client"

import { useQuery } from "@tanstack/react-query"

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
  return (
    useQuery({
      queryKey: orderQueryKeys.detail(orderId),
      // No queryFn of its own (not even `skipToken`): a refetch of the key then runs the room's.
      enabled: false,
      select: paymentOrderOf,
    }).data ?? null
  )
}
