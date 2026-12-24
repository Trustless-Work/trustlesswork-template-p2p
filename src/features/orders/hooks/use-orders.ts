"use client"

import { useInfiniteQuery, useQuery } from "@tanstack/react-query"

import { isFinalState } from "@/domain/order-state-machine"
import { HttpError } from "@/lib/http"
import { orderQueryKeys } from "@/lib/query-keys"
import type { OrderFilters } from "@/lib/schemas/order-filters.schema"

import { listOrders, readOrder } from "../services/orders.service"

const REFRESH_MS = 5_000
const FIRST_PAGE: string | null = null

export function useOrders(filters: OrderFilters, needsAction: boolean) {
  return useInfiniteQuery({
    queryKey: ["orders", "list", filters, needsAction] as const,
    queryFn: ({ pageParam, signal }) =>
      listOrders(filters, needsAction, pageParam, signal),
    initialPageParam: FIRST_PAGE,
    getNextPageParam: ({ nextCursor }) => nextCursor,
  })
}

/** Asks again while the page is visible, until nothing can change. */
export function useOrder(id: string) {
  return useQuery({
    queryKey: orderQueryKeys.detail(id),
    queryFn: ({ signal }) => readOrder(id, signal),
    refetchInterval: ({ state: { data, error } }) => {
      const isGone = error instanceof HttpError && error.kind === "not_found"
      return isGone || (data && isFinalState(data.state)) ? false : REFRESH_MS
    },
  })
}
