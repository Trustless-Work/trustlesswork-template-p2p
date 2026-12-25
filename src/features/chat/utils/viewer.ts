import type { ChatReader } from "@/domain/chat"
import { ORDER_STATES, type OrderState } from "@/domain/order"

export interface Viewer {
  readonly role: ChatReader | undefined
  readonly state: OrderState | undefined
}

const READERS: readonly string[] = ["buyer", "seller", "arbiter"]

const fieldOf = (order: unknown, name: string): unknown =>
  order !== null && typeof order === "object" && name in order
    ? (order as Record<string, unknown>)[name]
    : undefined

/**
 * Who reads the chat and the order's state, from what the order room keeps under
 * `orderQueryKeys.detail`. The chat only follows that cache: it never reads the order itself.
 */
export function viewerOf(order: unknown): Viewer {
  const role = fieldOf(order, "role")
  const state = fieldOf(order, "state")
  return {
    role:
      typeof role === "string" && READERS.includes(role)
        ? (role as ChatReader)
        : undefined,
    state: ORDER_STATES.find((known) => known === state),
  }
}
