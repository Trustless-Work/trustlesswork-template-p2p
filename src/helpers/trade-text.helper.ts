import { formatAmount } from "@/domain/money"
import { findPaymentMethod } from "@/domain/payment-method"
import type { DecimalAmount } from "@/types"

/** For a figure that cannot be calculated yet (style guide §2). */
const NO_FIGURE = "— —"

export function amountText(amount: DecimalAmount | null, unit: string): string {
  return amount ? `${formatAmount(amount)} ${unit}` : NO_FIGURE
}

export function methodsText(codes: readonly string[]): string {
  return codes.map((code) => findPaymentMethod(code)?.name ?? code).join(", ")
}
