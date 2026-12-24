import {
  ASSET_DECIMALS,
  calculateAssetAmount,
  calculateSettlement,
  compareAmounts,
  FIAT_DECIMALS,
  type FeePercents,
  fiatLimits,
  parseAmount,
  type Settlement,
} from "@/domain/money"
import { estimateFiat, type OfferDirection } from "@/domain/offer"
import { amountText } from "@/helpers/trade-text.helper"
import type { DecimalAmount } from "@/types"

/** What this feature needs to know of an offer. */
export interface OfferToAccept {
  readonly id: string
  readonly direction: OfferDirection
  readonly assetCode: string
  readonly fiatCurrency: string
  readonly price: DecimalAmount
  readonly minAmount: DecimalAmount
  readonly maxAmount: DecimalAmount
  readonly availableAmount: DecimalAmount
  readonly paymentWindowMinutes: number
  readonly methodCodes: readonly string[]
  readonly author: {
    readonly displayName: string | null
    readonly shortAddress: string
  }
}

/** In what the person writes the amount. */
export type AmountUnit = "asset" | "fiat"

export interface OrderPlan extends Settlement {
  readonly assetAmount: DecimalAmount
  readonly fiatAmount: DecimalAmount
}

type PlanResult = { readonly plan: OrderPlan } | { readonly problem: string }

export function limitsOf(
  { minAmount, maxAmount, availableAmount, price }: OfferToAccept,
  unit: AmountUnit
) {
  const max =
    compareAmounts(maxAmount, availableAmount) > 0 ? availableAmount : maxAmount
  return unit === "asset"
    ? { min: minAmount, max }
    : fiatLimits(minAmount, max, price)
}

/** The order for what a person wrote, or what is wrong with it. The server checks it again. */
export function planOrder(
  offer: OfferToAccept,
  { unit, text }: { readonly unit: AmountUnit; readonly text: string },
  fees: FeePercents
): PlanResult {
  const { price, assetCode, fiatCurrency } = offer
  const isFiat = unit === "fiat"
  const decimals = isFiat ? FIAT_DECIMALS : ASSET_DECIMALS
  const amount = parseAmount(text, decimals)
  if (!amount) {
    return {
      problem: `Enter an amount like 25.5, with up to ${decimals} decimals`,
    }
  }

  const { min, max } = limitsOf(offer, unit)
  if (compareAmounts(amount, min) < 0 || compareAmounts(amount, max) > 0) {
    const code = isFiat ? fiatCurrency : assetCode
    return {
      problem: `Enter between ${amountText(min, code)} and ${amountText(max, code)}`,
    }
  }

  const assetAmount = isFiat ? calculateAssetAmount(amount, price) : amount
  const fiatAmount = estimateFiat(assetAmount, price)
  if (!fiatAmount) return { problem: "This amount is too big" }

  return {
    plan: {
      assetAmount,
      fiatAmount,
      ...calculateSettlement(assetAmount, fees),
    },
  }
}
