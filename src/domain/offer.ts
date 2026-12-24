import type { DecimalAmount } from "@/types"

import {
  ASSET_DECIMALS,
  calculateFiatAmount,
  compareAmounts,
  parseAmount,
} from "./money"
import {
  type FiatCurrency,
  isFiatCurrency,
  paymentMethodsFor,
} from "./payment-method"

/** What the author of the offer does with the asset (OD-B10). */
export const OFFER_DIRECTIONS = ["SELL", "BUY"] as const
export type OfferDirection = (typeof OFFER_DIRECTIONS)[number]

/** `WITHDRAWN` is final: domain-model.md §2. */
export const OFFER_STATUSES = ["ACTIVE", "WITHDRAWN"] as const
export type OfferStatus = (typeof OFFER_STATUSES)[number]

/** Minutes the buyer has to pay (OD-B02, BR-08). */
export const PAYMENT_WINDOWS = [15, 30, 60] as const
export type PaymentWindow = (typeof PAYMENT_WINDOWS)[number]

export const PRICE_DECIMALS = 6

export interface OfferPaymentMethodInput {
  readonly methodCode: string
  /** Where the seller is paid. Null in a buy offer. */
  readonly paymentAccountId: string | null
}

/** As a person or a request writes it. */
export interface OfferInput {
  readonly direction: OfferDirection
  readonly fiatCurrency: string
  readonly price: string
  readonly minAmount: string
  readonly maxAmount: string
  readonly totalAmount: string
  readonly paymentWindowMinutes: number
  readonly paymentMethods: readonly OfferPaymentMethodInput[]
}

export interface OfferConditions extends OfferInput {
  readonly fiatCurrency: FiatCurrency
  readonly price: DecimalAmount
  readonly minAmount: DecimalAmount
  readonly maxAmount: DecimalAmount
  readonly totalAmount: DecimalAmount
  readonly paymentWindowMinutes: PaymentWindow
}

export interface OfferProblem {
  readonly field: keyof OfferInput
  readonly message: string
}

type OfferResult =
  | { readonly conditions: OfferConditions }
  | { readonly problems: readonly OfferProblem[] }

const NOTHING = "0" as DecimalAmount

function isPaymentWindow(minutes: number): minutes is PaymentWindow {
  return PAYMENT_WINDOWS.some((window) => window === minutes)
}

function parsePositive(text: string, decimals: number): DecimalAmount | null {
  const amount = parseAmount(text, decimals)
  return amount && compareAmounts(amount, NOTHING) > 0 ? amount : null
}

/** Null when the result is too big to be an amount. */
export function estimateFiat(
  assetAmount: DecimalAmount,
  price: DecimalAmount
): DecimalAmount | null {
  try {
    return calculateFiatAmount(assetAmount, price)
  } catch (error) {
    if (error instanceof RangeError) return null
    throw error
  }
}

function findMethodsProblem({
  direction,
  fiatCurrency,
  paymentMethods,
}: OfferInput): string | null {
  const codes = paymentMethods.map(({ methodCode }) => methodCode)
  const allowed = paymentMethodsFor(fiatCurrency).map(({ code }) => code)

  if (codes.length === 0) return "Choose at least one payment method"
  if (new Set(codes).size < codes.length) return "Choose each method once"
  if (codes.some((code) => !allowed.includes(code))) {
    return "Choose methods of this currency"
  }

  const isSale = direction === "SELL"
  if (
    paymentMethods.some(
      ({ paymentAccountId }) => (paymentAccountId !== null) !== isSale
    )
  ) {
    return isSale
      ? "Choose the account where you are paid"
      : "A buy offer has no payment account"
  }
  return null
}

/** Every rule of a new offer (OD-B02, OD-B08, OD-B10), or everything that is wrong with it. */
export function checkOffer(input: OfferInput): OfferResult {
  const problems: OfferProblem[] = []
  const report = (field: keyof OfferInput, message: string) =>
    problems.push({ field, message })

  const { fiatCurrency, paymentWindowMinutes } = input
  const price = parsePositive(input.price, PRICE_DECIMALS)
  const minAmount = parsePositive(input.minAmount, ASSET_DECIMALS)
  const maxAmount = parsePositive(input.maxAmount, ASSET_DECIMALS)
  const totalAmount = parsePositive(input.totalAmount, ASSET_DECIMALS)

  if (!isFiatCurrency(fiatCurrency)) {
    report("fiatCurrency", "Choose a currency")
  }
  if (!price) {
    report(
      "price",
      `Enter a price above 0, with up to ${PRICE_DECIMALS} decimals`
    )
  }
  const amounts = [
    ["minAmount", minAmount],
    ["maxAmount", maxAmount],
    ["totalAmount", totalAmount],
  ] as const
  for (const [field, amount] of amounts) {
    if (amount) continue
    report(
      field,
      `Enter an amount above 0, with up to ${ASSET_DECIMALS} decimals`
    )
  }

  if (minAmount && maxAmount && compareAmounts(minAmount, maxAmount) > 0) {
    report("maxAmount", "The maximum cannot be below the minimum")
  }
  if (maxAmount && totalAmount && compareAmounts(maxAmount, totalAmount) > 0) {
    report("totalAmount", "The total cannot be below the maximum")
  }
  if (price && minAmount) {
    const fiat = estimateFiat(minAmount, price)
    // An order worth 0.00 cannot be paid.
    if (fiat && compareAmounts(fiat, NOTHING) === 0) {
      report("minAmount", "At this price, the minimum is worth less than 0.01")
    }
  }
  if (price && totalAmount && !estimateFiat(totalAmount, price)) {
    report("totalAmount", "The total is too big at this price")
  }

  if (!isPaymentWindow(paymentWindowMinutes)) {
    report("paymentWindowMinutes", "Choose 15, 30 or 60 minutes")
  }
  const methodsProblem = findMethodsProblem(input)
  if (methodsProblem) report("paymentMethods", methodsProblem)

  if (
    problems.length > 0 ||
    !isFiatCurrency(fiatCurrency) ||
    !isPaymentWindow(paymentWindowMinutes) ||
    !price ||
    !minAmount ||
    !maxAmount ||
    !totalAmount
  ) {
    return { problems }
  }

  return {
    conditions: {
      ...input,
      fiatCurrency,
      paymentWindowMinutes,
      price,
      minAmount,
      maxAmount,
      totalAmount,
    },
  }
}

export interface OfferLiquidity {
  readonly status: OfferStatus
  readonly minAmount: DecimalAmount
  readonly availableAmount: DecimalAmount
}

export type OfferSituation = OfferStatus | "SOLD_OUT"

/** What people see. "Sold out" is calculated: a cancelled order brings the offer back. */
export function situationOf({
  status,
  minAmount,
  availableAmount,
}: OfferLiquidity): OfferSituation {
  if (status === "WITHDRAWN") return status
  return compareAmounts(availableAmount, minAmount) < 0 ? "SOLD_OUT" : "ACTIVE"
}

export interface OfferToTake extends OfferLiquidity {
  readonly authorId: string
  readonly maxAmount: DecimalAmount
}

export interface OrderRequest {
  readonly userId: string
  readonly isArbiter: boolean
  readonly amount: DecimalAmount
}

export type TakeProblem =
  | "ARBITER_CANNOT_TRADE"
  | "OWN_OFFER"
  | "OFFER_WITHDRAWN"
  | "OFFER_SOLD_OUT"
  | "AMOUNT_OUT_OF_LIMITS"
  | "NOT_ENOUGH_LIQUIDITY"

/** Why this person cannot take this amount of the offer, or null (§2, OD-B06, OD-B08). */
export function findTakeProblem(
  offer: OfferToTake,
  { userId, isArbiter, amount }: OrderRequest
): TakeProblem | null {
  if (isArbiter) return "ARBITER_CANNOT_TRADE"
  if (userId === offer.authorId) return "OWN_OFFER"

  const situation = situationOf(offer)
  if (situation === "WITHDRAWN") return "OFFER_WITHDRAWN"
  if (situation === "SOLD_OUT") return "OFFER_SOLD_OUT"

  if (
    compareAmounts(amount, offer.minAmount) < 0 ||
    compareAmounts(amount, offer.maxAmount) > 0
  ) {
    return "AMOUNT_OUT_OF_LIMITS"
  }
  return compareAmounts(amount, offer.availableAmount) > 0
    ? "NOT_ENOUGH_LIQUIDITY"
    : null
}
