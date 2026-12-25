// The order chat (#72): who reads, who writes, how much. Pure and browser-safe.
import type { OrderRole, OrderState } from "./order"
import { isFinalState } from "./order-state-machine"

/** `ChatMessage.body` is `VarChar(1000)`: characters, as PostgreSQL counts them (FR-022). */
export const CHAT_MAX_LENGTH = 1000
export const CHAT_TEXT_LIMITS = { min: 1, max: CHAT_MAX_LENGTH } as const

/** At most 10 messages per person and order in any 60 seconds (FR-023). */
export const CHAT_RATE = { messages: 10, seconds: 60 } as const

/** Messages per page, and the most a request may ask for (contract §4). */
export const CHAT_PAGE_SIZE = 50
/** How often the order room asks for new messages while it is visible. */
export const CHAT_POLL_SECONDS = 5

/** Who can be in the chat of an order: its parties, or the arbiter of a disputed one. */
export type ChatReader = OrderRole | "arbiter"

/** FR-024: the parties always; the arbiter only while the order is `IN_DISPUTE`. */
export function canReadChat(reader: ChatReader, state: OrderState): boolean {
  return reader !== "arbiter" || state === "IN_DISPUTE"
}

/** FR-021 (OD-B11): only the parties, and only until the order is `COMPLETED` or `CANCELLED`. */
export function canWriteChat(reader: ChatReader, state: OrderState): boolean {
  return reader !== "arbiter" && !isFinalState(state)
}

/**
 * FR-023: seconds to wait before this person may send again, or null when they may send now.
 * `recent` are the times of their messages in this order; only the last `CHAT_RATE.seconds` count.
 */
export function chatWaitSeconds(
  recent: readonly Date[],
  now: Date
): number | null {
  const windowMs = CHAT_RATE.seconds * 1000
  const inWindow = recent
    .map((at) => at.getTime())
    .filter((at) => now.getTime() - at < windowMs)
    .sort((a, b) => b - a)
  if (inWindow.length < CHAT_RATE.messages) return null

  // The window frees a place when the oldest of the last `messages` leaves it.
  const freedAt = inWindow[CHAT_RATE.messages - 1] + windowMs
  return Math.max(1, Math.ceil((freedAt - now.getTime()) / 1000))
}
