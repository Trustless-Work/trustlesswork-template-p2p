import { formatAmount } from "@/domain/money"

import type { Offer } from "../schemas/offer-response.schema"

export function limitsText({
  minAmount,
  maxAmount,
  assetCode,
}: Pick<Offer, "minAmount" | "maxAmount" | "assetCode">): string {
  return `${formatAmount(minAmount)} – ${formatAmount(maxAmount)} ${assetCode}`
}
