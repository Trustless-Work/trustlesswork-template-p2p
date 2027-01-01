"use client"

import { useCachedData } from "@/hooks/use-cached-data"
import { orderQueryKeys } from "@/lib/query-keys"

import {
  type CancellationOrder,
  cancellationOrderSchema,
} from "../schemas/cancellation.schema"

function cancellationOrderOf(order: unknown): CancellationOrder | null {
  const parsed = cancellationOrderSchema.safeParse(order)
  return parsed.success ? parsed.data : null
}

/**
 * The order as the room already reads it. Only watches the cache, never asks the server: whoever
 * moves the order (this page, another tab, the server), this feature follows it.
 */
export function useCancellationOrder(orderId: string) {
  return (
    useCachedData(orderQueryKeys.detail(orderId), cancellationOrderOf) ?? null
  )
}
