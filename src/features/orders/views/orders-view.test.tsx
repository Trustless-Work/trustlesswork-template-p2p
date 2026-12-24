// @vitest-environment happy-dom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import { useSyncExternalStore } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { createWrapper } from "@/hooks/testing/wallet"
import { http, HttpError } from "@/lib/http"

import { orderResponse } from "../testing/orders"
import { OrdersView } from "./orders-view"

// Next.js does the same: `replaceState` updates `useSearchParams`.
const listeners = new Set<() => void>()
vi.mock("next/navigation", () => ({
  useSearchParams: () => {
    const search = useSyncExternalStore(
      (listener) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
      () => window.location.search
    )
    return new URLSearchParams(search)
  },
}))

const get = vi.spyOn(http, "get")
const replaceState = window.history.replaceState.bind(window.history)
const page = (orders: object[], nextCursor: string | null = null) => ({
  orders,
  nextCursor,
  now: new Date().toISOString(),
})

/** Answers each of the two lists. */
function answer(waiting: object[], others: object[]) {
  get.mockImplementation(async (path) =>
    page(path.includes("needsAction=true") ? waiting : others)
  )
}

function show(search = "") {
  replaceState(null, "", `/orders${search}`)
  return render(<OrdersView />, { wrapper: createWrapper() })
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(window.history, "replaceState").mockImplementation((...change) => {
    replaceState(...change)
    listeners.forEach((listener) => listener())
  })
})
afterEach(cleanup)

describe("my orders", () => {
  it("puts first what needs my action, in the table and in the cards", async () => {
    answer(
      [orderResponse({ id: "o2", role: "seller", needsAction: true })],
      [orderResponse({ state: "COMPLETED", deadlineAt: null })]
    )
    show()
    const table = await screen.findByRole("table", { name: "Needs my action" })
    const cards = screen.getByRole("list", { name: "Needs my action" })
    for (const list of [table, cards]) {
      const inside = within(list)
      expect(
        inside
          .getByRole("link", { name: "Sell 50.00 USDC" })
          .getAttribute("href")
      ).toBe("/orders/o2")
      for (const text of [
        "46.00 EUR",
        "SEPA transfer",
        "Ana",
        "GABC…WXYZ",
        "Awaiting deposit",
      ]) {
        expect(inside.getByText(text)).toBeTruthy()
      }
      expect(inside.getByRole("timer").textContent).toMatch(/^(10:00|09:5\d)$/)
    }
    const other = await screen.findByRole("table", { name: "Other orders" })
    expect(within(other).getByText("Completed")).toBeTruthy()
    expect(within(other).queryByRole("timer")).toBeNull()
    const [first] = screen.getAllByRole("heading", { level: 2 })
    expect(first?.textContent).toBe("Needs my action")
  })

  it("filters both lists, and keeps the filters in the address", async () => {
    answer([], [orderResponse()])
    show("?role=seller&state=PAID")
    await screen.findByRole("table")
    expect(get.mock.calls.map(([path]) => path)).toEqual([
      "/api/orders?role=seller&needsAction=true",
      "/api/orders?role=seller&needsAction=false",
    ])

    fireEvent.click(screen.getByRole("button", { name: "Status: Any" }))
    fireEvent.click(
      await screen.findByRole("menuitemradio", { name: "In dispute" })
    )
    await waitFor(() =>
      expect(get.mock.lastCall?.[0]).toBe(
        "/api/orders?state=IN_DISPUTE&role=seller&needsAction=false"
      )
    )
    fireEvent.click(
      await screen.findByRole("button", { name: "Clear filters" })
    )
    expect(window.location.search).toBe("")
  })

  it("says when there is nothing, with and without filters", async () => {
    answer([], [])
    show()
    await screen.findByText("No orders yet")
    cleanup()
    show("?role=buyer")
    await screen.findByText("No orders with these filters")
  })

  it("offers to try again when the server does not answer", async () => {
    answer([], [orderResponse()])
    get.mockRejectedValueOnce(
      new HttpError("x", { kind: "network", status: null })
    )
    show()
    await screen.findByText("We could not read your orders")
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    await screen.findByText("None right now.")
  })
})
