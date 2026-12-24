/**
 * Query keys that more than one feature uses: one feature changes the server state, the other shows it.
 * Features never import each other, so the key lives here.
 */
export const orderQueryKeys = {
  detail: (id: string) => ["orders", "detail", id] as const,
}
