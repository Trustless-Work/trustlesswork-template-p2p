// @vitest-environment happy-dom
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/react-query"
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react"
import { useState } from "react"
import { afterEach, expect, it, vi } from "vitest"

import { orderDetailResponse } from "@/features/orders/testing/orders"
import { orderQueryKeys } from "@/lib/query-keys"

import { useEscrowPanel } from "./use-escrow-panel"
import { http } from "@/lib/http"

afterEach(cleanup)
// Its own reads are not under test here.
vi.spyOn(http, "get").mockReturnValue(new Promise(() => {}))

/** The room's own reading of the order, as `useOrder` keeps it. */
const read = vi.fn(async () => ({
  ...orderDetailResponse({ state: "IN_CUSTODY", role: "buyer" }),
  clockOffset: 0,
}))
const Room = ({ children }: { children: React.ReactNode }) => {
  useQuery({ queryKey: orderQueryKeys.detail("o1"), queryFn: read })
  return children
}
/** This area re-renders on its own (a poll, a message): the room does not. */
const Watcher = () => {
  const [count, setCount] = useState(0)
  useEscrowPanel("o1")
  return <button onClick={() => setCount(count + 1)}>render again</button>
}

it("watching the room's order never stops the room from reading it again (T038)", async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(
    <QueryClientProvider client={client}>
      <Room>
        <Watcher />
      </Room>
    </QueryClientProvider>
  )
  await waitFor(() => expect(read).toHaveBeenCalledTimes(1))
  fireEvent.click(screen.getByRole("button", { name: "render again" }))

  // What the payment area does each time the network answers a signature.
  await act(() =>
    client.invalidateQueries({ queryKey: orderQueryKeys.detail("o1") })
  )
  await waitFor(() => expect(read).toHaveBeenCalledTimes(2))
  expect(
    client.getQueryCache().find({ queryKey: orderQueryKeys.detail("o1") })
      ?.state.error
  ).toBeNull()
})
