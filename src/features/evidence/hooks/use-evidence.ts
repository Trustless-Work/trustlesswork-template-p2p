"use client"

import { useQuery } from "@tanstack/react-query"

import { listEvidence } from "../services/evidence.service"

export const evidenceKey = (orderId: string) => ["evidence", orderId] as const

export function useEvidence(orderId: string) {
  return useQuery({
    queryKey: evidenceKey(orderId),
    queryFn: ({ signal }) => listEvidence(orderId, signal),
  })
}
