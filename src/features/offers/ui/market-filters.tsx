"use client"

import { useState } from "react"

import { FilterMenu } from "@/components/shared/filter-menu"
import { Button } from "@/components/ui/button"
import {
  FIAT_CURRENCIES,
  PAYMENT_METHODS,
  paymentMethodsFor,
} from "@/domain/payment-method"

import type { useMarketFilters } from "../hooks/use-market-filters"
import { AmountFilter } from "./amount-filter"

interface MarketFiltersProps {
  assetCode: string
  market: ReturnType<typeof useMarketFilters>
}

export const MarketFilters = ({ assetCode, market }: MarketFiltersProps) => {
  const { currency, method, amount } = market.filters
  // A new key empties the text of the amount.
  const [clearedTimes, setClearedTimes] = useState(0)

  return (
    <div
      role="group"
      aria-label="Filters"
      className="flex flex-wrap items-end gap-3"
    >
      <AmountFilter
        key={clearedTimes}
        assetCode={assetCode}
        initialValue={amount}
        onValueChange={market.chooseAmount}
      />
      <div className="flex min-h-13.5 flex-wrap items-center gap-3">
        <FilterMenu
          label="Currency"
          value={currency}
          options={FIAT_CURRENCIES}
          onValueChange={market.chooseCurrency}
        />
        <FilterMenu
          label="Method"
          value={method}
          options={currency ? paymentMethodsFor(currency) : PAYMENT_METHODS}
          onValueChange={market.chooseMethod}
        />
        {market.hasFilters && (
          <Button
            variant="outline"
            size="lg"
            onClick={() => {
              market.clear()
              setClearedTimes((times) => times + 1)
            }}
          >
            Clear filters
          </Button>
        )}
      </div>
    </div>
  )
}
