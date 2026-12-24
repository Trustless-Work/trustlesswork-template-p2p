import { z } from "zod"

import { ASSET_DECIMALS, compareAmounts, parseAmount } from "@/domain/money"
import { findPaymentMethod, isFiatCurrency } from "@/domain/payment-method"
import type { DecimalAmount } from "@/types"

const NOTHING = "0" as DecimalAmount

const filters = {
  currency: z.string().refine(isFiatCurrency),
  method: z.string().refine((code) => findPaymentMethod(code) !== undefined),
  /** In the asset, like the limits of an offer. */
  amount: z.string().transform((text, context): DecimalAmount => {
    const amount = parseAmount(text, ASSET_DECIMALS)
    if (amount && compareAmounts(amount, NOTHING) > 0) return amount
    context.addIssue({ code: "custom", message: "Enter an amount above 0" })
    return z.NEVER
  }),
}

/** For the endpoint: a wrong filter is an error. */
export const marketFiltersSchema = z.object(filters).partial()

export type MarketFilters = z.output<typeof marketFiltersSchema>

/** For the address of the page: a wrong filter is ignored. */
export function readMarketFilters(params: URLSearchParams): MarketFilters {
  return {
    currency: filters.currency.safeParse(params.get("currency")).data,
    method: filters.method.safeParse(params.get("method")).data,
    amount: filters.amount.safeParse(params.get("amount")).data,
  }
}
