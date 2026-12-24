import {
  ASSET_DECIMALS,
  calculateSettlement,
  type FeePercents,
  parseAmount,
  type Settlement,
} from "@/domain/money"
import { estimateFiat, PRICE_DECIMALS } from "@/domain/offer"
import type { DecimalAmount } from "@/types"

interface OfferFigures {
  readonly price: string
  readonly minAmount: string
  readonly maxAmount: string
  readonly totalAmount: string
}

export interface SummaryFigures {
  readonly minFiat: DecimalAmount | null
  readonly maxFiat: DecimalAmount | null
  readonly totalFiat: DecimalAmount | null
  /** One order of the maximum amount. */
  readonly example: (Settlement & { readonly amount: DecimalAmount }) | null
}

/** What the summary shows while a person types: null for what cannot be calculated yet. */
export function summarizeOffer(
  figures: OfferFigures,
  fees: FeePercents
): SummaryFigures {
  const price = parseAmount(figures.price, PRICE_DECIMALS)
  const toFiat = (text: string) => {
    const amount = parseAmount(text, ASSET_DECIMALS)
    return price && amount && estimateFiat(amount, price)
  }
  const amount = parseAmount(figures.maxAmount, ASSET_DECIMALS)

  return {
    minFiat: toFiat(figures.minAmount),
    maxFiat: toFiat(figures.maxAmount),
    totalFiat: toFiat(figures.totalAmount),
    example: amount && { amount, ...calculateSettlement(amount, fees) },
  }
}
