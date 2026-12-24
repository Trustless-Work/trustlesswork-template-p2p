import { type DecimalAmount, isDecimalAmount } from "@/types"

/** A Prisma `Decimal` as text. `toString` would write small amounts as `1e-7`. */
export function toDecimalAmount(value: { toFixed(): string }): DecimalAmount {
  const amount = value.toFixed()
  if (!isDecimalAmount(amount)) throw new Error("A stored amount is not valid")
  return amount
}
