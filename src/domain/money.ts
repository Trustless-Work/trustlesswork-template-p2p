import { type DecimalAmount, isDecimalAmount } from "@/types"

/** Decimals of the escrow asset on Stellar. */
export const ASSET_DECIMALS = 7
export const FIAT_DECIMALS = 2

/** What Trustless Work charges on every settlement (TW-FEE-1). Nobody can configure it. */
export const PROTOCOL_FEE_PERCENT = "0.3"

const FEE_PERCENT = /^\d{1,3}(\.\d{1,2})?$/
/** A fee of 1 % is 100 basis points; 100 % is 10000. */
const PERCENT_DECIMALS = 2
const FULL_BASIS_POINTS = BigInt(10_000)

export interface FeePercents {
  /** At most 2 decimals, for example `0.3`. */
  readonly protocolFeePercent: string
  readonly platformFeePercent: string
}

export interface Settlement {
  readonly protocolFee: DecimalAmount
  readonly platformFee: DecimalAmount
  readonly net: DecimalAmount
}

/** Every amount is calculated as a whole number of its smallest unit. */
function toUnits(value: string, decimals: number): bigint {
  const [whole = "", fraction = ""] = value.split(".")
  return BigInt(whole + fraction.padEnd(decimals, "0"))
}

function toAssetUnits(amount: DecimalAmount): bigint {
  if (!isDecimalAmount(amount)) throw new RangeError("Invalid amount")
  return toUnits(amount, ASSET_DECIMALS)
}

function toAmount(units: bigint, decimals: number): DecimalAmount {
  const digits = units.toString().padStart(decimals + 1, "0")
  const amount = `${digits.slice(0, -decimals)}.${digits.slice(-decimals)}`

  if (!isDecimalAmount(amount)) throw new RangeError("Amount out of range")
  return amount
}

function toBasisPoints(percent: string): bigint {
  if (!FEE_PERCENT.test(percent)) throw new RangeError("Invalid fee percent")
  return toUnits(percent, PERCENT_DECIMALS)
}

/**
 * Splits an order amount into both fees and what the receiver gets (BR-02, OD-B12).
 * Each fee is rounded down to 7 decimals and the receiver gets the remainder, like the
 * escrow contract (RD-09). The result on Stellar is the authority: show this as an estimate.
 */
export function calculateSettlement(
  amount: DecimalAmount,
  { protocolFeePercent, platformFeePercent }: FeePercents
): Settlement {
  const protocolPoints = toBasisPoints(protocolFeePercent)
  const platformPoints = toBasisPoints(platformFeePercent)
  if (protocolPoints + platformPoints > FULL_BASIS_POINTS) {
    throw new RangeError("Fees above 100 %")
  }

  const gross = toAssetUnits(amount)
  const protocolFee = (gross * protocolPoints) / FULL_BASIS_POINTS
  const platformFee = (gross * platformPoints) / FULL_BASIS_POINTS

  return {
    protocolFee: toAmount(protocolFee, ASSET_DECIMALS),
    platformFee: toAmount(platformFee, ASSET_DECIMALS),
    net: toAmount(gross - protocolFee - platformFee, ASSET_DECIMALS),
  }
}

/**
 * What the buyer pays, with `price` in fiat per asset unit. Rounded to 2 decimals, half up
 * (RD-09). A tiny order can give `0.00`, which the database does not accept.
 */
export function calculateFiatAmount(
  assetAmount: DecimalAmount,
  price: DecimalAmount
): DecimalAmount {
  const product = toAssetUnits(assetAmount) * toAssetUnits(price)
  const divisor = BigInt(10) ** BigInt(2 * ASSET_DECIMALS - FIAT_DECIMALS)

  return toAmount((product + divisor / BigInt(2)) / divisor, FIAT_DECIMALS)
}

/** The fiat limits of an order, rounded inwards: what they buy is always within `min` and `max`. */
export function fiatLimits(
  min: DecimalAmount,
  max: DecimalAmount,
  price: DecimalAmount
): { readonly min: DecimalAmount; readonly max: DecimalAmount } {
  const divisor = BigInt(10) ** BigInt(2 * ASSET_DECIMALS - FIAT_DECIMALS)
  const minProduct = toAssetUnits(min) * toAssetUnits(price)
  const maxProduct = toAssetUnits(max) * toAssetUnits(price)

  return {
    min: toAmount((minProduct + divisor - BigInt(1)) / divisor, FIAT_DECIMALS),
    max: toAmount(maxProduct / divisor, FIAT_DECIMALS),
  }
}

/** How much asset an amount of fiat buys, rounded down to 7 decimals. */
export function calculateAssetAmount(
  fiatAmount: DecimalAmount,
  price: DecimalAmount
): DecimalAmount {
  const scale = BigInt(10) ** BigInt(ASSET_DECIMALS)
  return toAmount(
    (toAssetUnits(fiatAmount) * scale) / toAssetUnits(price),
    ASSET_DECIMALS
  )
}

/** The exact sum, in units of 7 decimals: never floats (TW-API-6). */
export function sumAmounts(amounts: readonly DecimalAmount[]): DecimalAmount {
  const total = amounts.reduce(
    (sum, amount) => sum + toAssetUnits(amount),
    BigInt(0)
  )
  return toAmount(total, ASSET_DECIMALS)
}

/** `a − b`, exact; null when `b` is bigger (an amount is never negative). */
export function subtractAmounts(
  a: DecimalAmount,
  b: DecimalAmount
): DecimalAmount | null {
  const difference = toAssetUnits(a) - toAssetUnits(b)
  return difference < BigInt(0) ? null : toAmount(difference, ASSET_DECIMALS)
}

/** Negative when `a` is smaller, zero when they are equal, positive when it is bigger. */
export function compareAmounts(a: DecimalAmount, b: DecimalAmount): number {
  const difference = toAssetUnits(a) - toAssetUnits(b)
  return difference === BigInt(0) ? 0 : difference > BigInt(0) ? 1 : -1
}

/** Reads what a person typed. Null when it is not a plain amount or has too many decimals. */
export function parseAmount(
  text: string,
  maxDecimals: number
): DecimalAmount | null {
  const value = text.trim()
  const [, fraction = ""] = value.split(".")

  return isDecimalAmount(value) && fraction.length <= maxDecimals ? value : null
}

/** At least 2 decimals, and no zeros at the end after them: `98.7000000` → `98.70`. */
export function formatAmount(amount: DecimalAmount): string {
  const [whole, fraction = ""] = amount.split(".")
  return `${whole}.${fraction.replace(/0+$/, "").padEnd(FIAT_DECIMALS, "0")}`
}
