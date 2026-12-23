/** Closed list: docs/product/business-context.md §5. */
export const ORDER_STATES = [
  "CREATED",
  "IN_CUSTODY",
  "PAYMENT_MARKED",
  "IN_DISPUTE",
  "COMPLETED",
  "CANCELLED",
] as const
export type OrderState = (typeof ORDER_STATES)[number]

/** The two parties of an order. */
export const ORDER_ROLES = ["buyer", "seller"] as const
export type OrderRole = (typeof ORDER_ROLES)[number]

/** Everyone who can act on an order: docs/product/business-context.md §2. */
export const ACTORS = [...ORDER_ROLES, "arbiter", "platform"] as const
export type Actor = (typeof ACTORS)[number]
