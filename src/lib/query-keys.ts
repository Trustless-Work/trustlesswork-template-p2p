/**
 * Query keys that more than one feature uses: one feature changes the server state, the other shows it.
 * Features never import each other, so the key lives here.
 */
export const orderQueryKeys = {
  detail: (id: string) => ["orders", "detail", id] as const,
}

/** The order's state from what the `detail` key holds, for a feature that only follows it. */
export function orderStateOf(order: unknown): string | undefined {
  return order !== null &&
    typeof order === "object" &&
    "state" in order &&
    typeof order.state === "string"
    ? order.state
    : undefined
}
