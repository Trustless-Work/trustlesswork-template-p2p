"use client"

import { useQuery } from "@tanstack/react-query"

import { readPaymentDetails } from "../services/payment.service"

export const paymentKeys = {
  details: (orderId: string) => ["payment", "details", orderId] as const,
  confirm: (orderId: string, txId: string) =>
    ["payment", "confirm", orderId, txId] as const,
  result: (orderId: string) => ["payment", "result", orderId] as const,
}

/**
 * The frozen payment details (BR-07), asked for only when the caller allows it. Kept in memory
 * while shown and dropped right after (`gcTime: 0`): never in storage, the URL or a log.
 */
export function usePaymentDetails(orderId: string, isAllowed: boolean) {
  return useQuery({
    queryKey: paymentKeys.details(orderId),
    queryFn: ({ signal }) => readPaymentDetails(orderId, signal),
    enabled: isAllowed,
    staleTime: Infinity,
    gcTime: 0,
  })
}
