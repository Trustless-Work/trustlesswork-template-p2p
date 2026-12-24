type QueryValues = Readonly<Record<string, string | null | undefined>>

/** The path with the values that exist. */
export function withQuery(path: string, values: QueryValues): string {
  const query = new URLSearchParams()
  for (const [name, value] of Object.entries(values)) {
    if (value) query.set(name, value)
  }
  return query.size > 0 ? `${path}?${query}` : path
}

/** Changes the address of the page without asking the server for it. Undefined removes a value. */
export function changeAddress(changes: QueryValues): void {
  const params = new URLSearchParams(window.location.search)
  for (const [name, value] of Object.entries(changes)) {
    if (value) params.set(name, value)
    else params.delete(name)
  }
  const query = params.size > 0 ? `?${params}` : ""
  window.history.replaceState(null, "", window.location.pathname + query)
}
