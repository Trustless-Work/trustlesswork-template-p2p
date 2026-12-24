"use client"

import {
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query"
import { toast } from "sonner"

import type { OfferDirection } from "@/domain/offer"
import { HttpError } from "@/lib/http"
import type { MarketFilters } from "@/lib/schemas/market-filters.schema"

import {
  listMarketOffers,
  listOwnOffers,
  withdrawOffer,
} from "../services/offers.service"

export const offerKeys = {
  all: ["offers"] as const,
  market: (direction: OfferDirection, filters: MarketFilters) =>
    ["offers", "market", direction, filters] as const,
  mine: ["offers", "mine"] as const,
}

const FIRST_PAGE: string | null = null

export function useMarketOffers(
  direction: OfferDirection,
  filters: MarketFilters
) {
  return useInfiniteQuery({
    queryKey: offerKeys.market(direction, filters),
    queryFn: ({ pageParam, signal }) =>
      listMarketOffers(direction, filters, pageParam, signal),
    initialPageParam: FIRST_PAGE,
    getNextPageParam: ({ nextCursor }) => nextCursor,
  })
}

export function useOwnOffers() {
  return useInfiniteQuery({
    queryKey: offerKeys.mine,
    queryFn: ({ pageParam, signal }) => listOwnOffers(pageParam, signal),
    initialPageParam: FIRST_PAGE,
    getNextPageParam: ({ nextCursor }) => nextCursor,
  })
}

/** `onDone` runs when the offer is withdrawn, here or before in another tab. */
export function useWithdrawOffer(id: string, onDone: () => void) {
  const queryClient = useQueryClient()
  const finish = async (message: string) => {
    toast.success(message)
    await queryClient.invalidateQueries({ queryKey: offerKeys.all })
    onDone()
  }

  return useMutation({
    mutationFn: () => withdrawOffer(id),
    onSuccess: () => finish("Offer withdrawn"),
    onError: async (error) => {
      if (
        error instanceof HttpError &&
        error.code === "OFFER_ALREADY_WITHDRAWN"
      ) {
        await finish("This offer was already withdrawn")
      }
    },
  })
}
