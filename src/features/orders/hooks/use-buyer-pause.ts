"use client"

import { useQuery } from "@tanstack/react-query"

import { useTimeLeft } from "@/hooks/use-time-left"

import { readBuyerPause } from "../services/orders.service"

export const buyerPauseKey = ["orders", "buyer-pause"] as const

/**
 * Until when the user cannot buy (FR-012), or null. It ends by itself on screen at that time; only
 * someone about to buy asks for it.
 */
export function useBuyerPause(isBuying: boolean): string | null {
  const { data } = useQuery({
    queryKey: buyerPauseKey,
    queryFn: ({ signal }) => readBuyerPause(signal),
    enabled: isBuying,
  })
  const until = (isBuying && data) || null
  const left = useTimeLeft({ deadlineAt: until, clockOffset: 0 })
  return left ? until : null
}
