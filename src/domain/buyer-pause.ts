import type { OrderRole } from "./order"
import type { OrderAction } from "./order-state-machine"

/** OD-B24 (BR-10): 3 counted cancellations within 24 hours pause the buyer for 24 hours. */
export const PAUSE_COUNT = 3
export const PAUSE_WINDOW_HOURS = 24
export const PAUSE_HOURS = 24

const MS_PER_HOUR = 3_600_000
const WINDOW_MS = PAUSE_WINDOW_HOURS * MS_PER_HOUR
const PAUSE_MS = PAUSE_HOURS * MS_PER_HOUR

/** How far back a counted cancellation can still pause someone now: the window plus the pause. */
export const PAUSE_LOOKBACK_MS = WINDOW_MS + PAUSE_MS

/** The cancellations of the buyer, or of time that the buyer let run out, after a deposit. */
const COUNTED: readonly OrderAction[] = [
  "BUYER_CANCELLATION",
  "PAYMENT_TIMEOUT",
]

/** A cancelled order of the user, as far as the pause goes. */
export interface CancelledOrder {
  /** The user's role in it. */
  readonly role: OrderRole
  /** Its history has `IN_CUSTODY`: the seller's deposit was verified. */
  readonly reachedCustody: boolean
  /** The reason of its move to `CANCELLED`. */
  readonly reason: string
  /** When the cancellation was accepted or the timeout decided. */
  readonly settlementIntentAt: Date | null
}

/**
 * FR-012: counted only as buyer, after custody, and cancelled by the buyer or by the payment time
 * limit. A cancellation in `CREATED`, by the seller, or by the deposit time limit never counts.
 */
export function isCounted(order: CancelledOrder): boolean {
  return (
    order.role === "buyer" &&
    order.reachedCustody &&
    (COUNTED as readonly string[]).includes(order.reason) &&
    order.settlementIntentAt !== null
  )
}

/**
 * Until when the user cannot be the buyer of a new order, or null when they can now. Each run of 3
 * counted cancellations within 24 hours (the first and the third at most 24 hours apart) pauses
 * from the third's time until 24 hours after it; the latest such end wins.
 */
export function pausedUntil(
  orders: readonly CancelledOrder[],
  now: Date
): Date | null {
  const times = orders
    .filter(isCounted)
    .map(({ settlementIntentAt }) => settlementIntentAt?.getTime() ?? 0)
    .sort((a, b) => a - b)

  let until: number | null = null
  for (let third = PAUSE_COUNT - 1; third < times.length; third += 1) {
    const first = times[third - (PAUSE_COUNT - 1)]
    if (times[third] - first <= WINDOW_MS) until = times[third] + PAUSE_MS
  }
  return until !== null && until > now.getTime() ? new Date(until) : null
}
