"use client"

import { useQuery } from "@tanstack/react-query"

import { readEscrowPanel } from "../services/escrow-panel.service"

/** Asks for the escrow until the seller deposits; after that, on each visit. */
const WAITING_MS = 10_000

export const escrowKeys = {
  panel: (orderId: string) => ["custody", "escrow", orderId] as const,
}

export function useEscrowPanel(orderId: string) {
  return useQuery({
    queryKey: escrowKeys.panel(orderId),
    queryFn: ({ signal }) => readEscrowPanel(orderId, signal),
    refetchInterval: ({ state: { data } }) =>
      data?.exists === false ? WAITING_MS : false,
  })
}
