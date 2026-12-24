"use client"

import { useMemo } from "react"
import { useSearchParams } from "next/navigation"

import type { OfferDirection } from "@/domain/offer"
import { findPaymentMethod } from "@/domain/payment-method"
import {
  type MarketFilters,
  readMarketFilters,
} from "@/lib/schemas/market-filters.schema"

/** What the person wants to do. The offers they need go in the other direction. */
export type MarketTab = "buy" | "sell"

const OFFERS_OF_TAB: Readonly<Record<MarketTab, OfferDirection>> = {
  buy: "SELL",
  sell: "BUY",
}

type Changes = Partial<Record<"tab" | keyof MarketFilters, string | undefined>>

function changeAddress(changes: Changes): void {
  const params = new URLSearchParams(window.location.search)
  for (const [name, value] of Object.entries(changes)) {
    if (value === undefined) params.delete(name)
    else params.set(name, value)
  }
  const query = params.size > 0 ? `?${params}` : ""
  window.history.replaceState(null, "", window.location.pathname + query)
}

/** The tab and the filters live in the address: a link or a reload shows the same offers. */
export function useMarketFilters() {
  const params = useSearchParams()
  const filters = useMemo(() => readMarketFilters(params), [params])
  const tab: MarketTab = params.get("tab") === "sell" ? "sell" : "buy"

  return {
    tab,
    direction: OFFERS_OF_TAB[tab],
    filters,
    hasFilters: Object.values(filters).some((value) => value !== undefined),
    chooseTab: (next: MarketTab) =>
      changeAddress({ tab: next === "sell" ? next : undefined }),
    chooseCurrency: (currency: string | undefined) => {
      const method = findPaymentMethod(filters.method ?? "")
      const isKept =
        !currency || method?.currencies.some((code) => code === currency)
      changeAddress({ currency, ...(!isKept && { method: undefined }) })
    },
    chooseMethod: (method: string | undefined) => changeAddress({ method }),
    chooseAmount: (amount: string | undefined) => changeAddress({ amount }),
    clear: () =>
      changeAddress({
        currency: undefined,
        method: undefined,
        amount: undefined,
      }),
  }
}
