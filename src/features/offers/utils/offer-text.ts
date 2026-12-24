import { formatAmount } from "@/domain/money"
import { findPaymentMethod } from "@/domain/payment-method"
import type { DecimalAmount } from "@/types"

import type { Offer } from "../schemas/offer-response.schema"

/** For a figure that cannot be calculated yet (style guide §2). */
export const NO_FIGURE = "— —"

export function amountText(amount: DecimalAmount | null, unit: string): string {
  return amount ? `${formatAmount(amount)} ${unit}` : NO_FIGURE
}

export function limitsText({
  minAmount,
  maxAmount,
  assetCode,
}: Pick<Offer, "minAmount" | "maxAmount" | "assetCode">): string {
  return `${formatAmount(minAmount)} – ${formatAmount(maxAmount)} ${assetCode}`
}

export function methodsText(codes: readonly string[]): string {
  return codes.map((code) => findPaymentMethod(code)?.name ?? code).join(", ")
}
