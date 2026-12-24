import { type DecimalAmount, isDecimalAmount } from "@/types"

/** Below 10^8 with 7 decimals a double holds every digit exactly (15 significant). */
const LIMIT = 100_000_000
const ASSET_DECIMALS = 7

/** An app amount as the number a Trustless Work write payload takes (TW-API-6). */
export function toApiNumber(amount: DecimalAmount): number {
  if (!isDecimalAmount(amount)) throw new RangeError("Invalid amount")

  const value = Number(amount)
  if (value >= LIMIT) throw new RangeError("Amount out of range")
  return value
}

export function isApiNumber(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value >= 0 &&
    value < LIMIT
  )
}

/** A number read from an on-chain answer as an app amount, `toFixed(7)` (TW-API-6). */
export function fromApiNumber(value: number): DecimalAmount {
  if (!isApiNumber(value)) throw new RangeError("Amount out of range")

  const amount = value.toFixed(ASSET_DECIMALS)
  if (!isDecimalAmount(amount)) throw new RangeError("Amount out of range")
  return amount
}
