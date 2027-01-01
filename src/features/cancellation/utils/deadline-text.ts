import type { OrderState } from "@/domain/order"

/** The last stretch before a deadline, with a warning on screen (FR-034, FR-042). */
export const WARNING_MS = 5 * 60_000

export type DeadlinePhase = "calm" | "warning" | "over"

/** Where the countdown is; null without a deadline. */
export function phaseOf(left: number | null): DeadlinePhase | null {
  if (left === null) return null
  if (left === 0) return "over"
  return left <= WARNING_MS ? "warning" : "calm"
}

export type Viewer = "buyer" | "seller" | "arbiter"

/** What happens when the time of this state ends, for who looks (FR-033); null where no limit waits. */
export function consequenceText(
  state: OrderState,
  role: Viewer,
  assetCode: string
): string | null {
  if (role === "arbiter") return null
  switch (state) {
    case "CREATED":
      return `If the ${assetCode} is not deposited in time, the order is cancelled.`
    case "IN_CUSTODY":
      return role === "buyer"
        ? `If you do not mark paid in time, the order is cancelled and the ${assetCode} returns to the seller, minus fees.`
        : `If the buyer does not mark paid in time, the order is cancelled and your ${assetCode} returns, minus fees.`
    case "PAYMENT_MARKED":
      return role === "buyer"
        ? "If the seller does not confirm in time, the order goes to dispute and an arbiter decides."
        : "If you do not confirm in time, the order goes to dispute and an arbiter decides."
    default:
      return null
  }
}

/** FR-042: the buyer who may have paid and not said so yet (OD-B25). */
export function payingWarningText(assetCode: string): string {
  return `Time is almost up. If you already paid, press "I have paid" now. After the limit the ${assetCode} returns to the seller and you can no longer open a dispute.`
}

export const WARNING_TITLE = "Time is almost up"

/** What a screen reader hears once when the last 5 minutes start. */
export function warningAnnouncement(
  state: OrderState,
  role: Viewer,
  assetCode: string
): string {
  if (state === "IN_CUSTODY" && role === "buyer") {
    return payingWarningText(assetCode)
  }
  return `${WARNING_TITLE}: less than 5 minutes left. ${consequenceText(state, role, assetCode) ?? ""}`.trim()
}
