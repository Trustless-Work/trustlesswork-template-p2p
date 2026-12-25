import type { OrderState } from "./order"

/** When the buyer sees where to pay: while the order is open after the deposit (OD-B09, OD-B21). */
export const DETAILS_STATES = [
  "IN_CUSTODY",
  "PAYMENT_MARKED",
  "IN_DISPUTE",
] as const satisfies readonly OrderState[]

export function canBuyerSeeDetails(state: OrderState): boolean {
  return DETAILS_STATES.some((allowed) => allowed === state)
}

/**
 * What the buyer writes in the transfer: the last 8 hex characters of the order id, as `XXXX-XXXX`.
 * They are random bits of the uuid v7; its first characters are a timestamp that orders created
 * within about 65 s share (research.md §5).
 */
export function paymentReference(orderId: string): string {
  const tail = orderId.replace(/-/g, "").slice(-8).toUpperCase()
  return `${tail.slice(0, 4)}-${tail.slice(4)}`
}
