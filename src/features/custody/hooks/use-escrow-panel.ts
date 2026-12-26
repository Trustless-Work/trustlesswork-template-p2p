"use client"

import { keepPreviousData, useQuery } from "@tanstack/react-query"

import { orderQueryKeys, orderStateOf } from "@/lib/query-keys"

import { readEscrowPanel } from "../services/escrow-panel.service"

/** Asks for the escrow until the seller deposits; after that, on each visit and each change of the order. */
const WAITING_MS = 10_000

export const escrowKeys = {
  panel: (orderId: string) => ["custody", "escrow", orderId] as const,
}

/**
 * The order's state, as the order room already reads it. Only watches the cache: never asks the server.
 * Whoever moves the order (this page, another tab, the server), the panel follows it.
 */
function useOrderState(orderId: string) {
  return useQuery({
    queryKey: orderQueryKeys.detail(orderId),
    // No queryFn of its own (not even `skipToken`): a refetch of the key then runs the room's.
    enabled: false,
    select: orderStateOf,
  }).data
}

export function useEscrowPanel(orderId: string) {
  const orderState = useOrderState(orderId)
  return useQuery({
    // A new state is a new key: the panel is read once more, and the one shown stays meanwhile.
    queryKey: [...escrowKeys.panel(orderId), orderState ?? null] as const,
    queryFn: ({ signal }) => readEscrowPanel(orderId, signal),
    placeholderData: keepPreviousData,
    refetchInterval: ({ state: { data } }) =>
      data?.exists === false ? WAITING_MS : false,
  })
}
