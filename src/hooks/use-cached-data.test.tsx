// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, cleanup, renderHook } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"

import { useCachedData } from "./use-cached-data"

afterEach(cleanup)

const KEY = ["orders", "detail", "o1"] as const
const stateOf = (data: unknown) => (data as { state: string }).state

it("follows what the cache holds, without a query of its own", () => {
  const error = vi.spyOn(console, "error")
  const client = new QueryClient()
  const { result } = renderHook(() => useCachedData(KEY, stateOf), {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  })
  expect(result.current).toBeUndefined()

  act(() => client.setQueryData(KEY, { state: "IN_CUSTODY" }))
  expect(result.current).toBe("IN_CUSTODY")
  act(() => client.setQueryData(KEY, { state: "PAYMENT_MARKED" }))
  expect(result.current).toBe("PAYMENT_MARKED")

  // No observer, so nothing of it can be left on the query, and no warning about a missing queryFn.
  expect(
    client.getQueryCache().find({ queryKey: KEY })?.observers
  ).toHaveLength(0)
  expect(error).not.toHaveBeenCalled()
})
