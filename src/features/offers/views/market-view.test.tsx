// @vitest-environment happy-dom
import {
  act,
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

import { offerResponse } from "../testing/offers"
import { MarketView } from "./market-view"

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
const lastPath = () => get.mock.lastCall?.[0]
const replaceState = window.history.replaceState.bind(window.history)

function show(
  search = "",
  renderAccept?: React.ComponentProps<typeof MarketView>["renderAccept"]
) {
  replaceState(null, "", `/market${search}`)
  return render(<MarketView assetCode="USDC" renderAccept={renderAccept} />, {
    wrapper: createWrapper(),
  })
}

async function choose(menu: RegExp, option: string) {
  fireEvent.click(screen.getByRole("button", { name: menu }))
  fireEvent.click(await screen.findByRole("menuitemradio", { name: option }))
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(window.history, "replaceState").mockImplementation((...change) => {
    replaceState(...change)
    listeners.forEach((listener) => listener())
  })
  get.mockResolvedValue({ offers: [offerResponse()], nextCursor: null })
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe("market", () => {
  it("shows sell offers to who wants to buy, and buy offers to who wants to sell", async () => {
    show()
    await screen.findAllByText("Ana")
    expect(lastPath()).toBe("/api/offers?direction=SELL")

    fireEvent.click(screen.getByRole("radio", { name: "Sell" }))
    await waitFor(() => expect(lastPath()).toBe("/api/offers?direction=BUY"))
    expect(window.location.search).toBe("?tab=sell")
  })

  it("shows the conditions, in the table and in the cards", async () => {
    show()
    const table = within(await screen.findByRole("table"))
    const cards = within(screen.getByRole("list"))

    for (const text of [
      "GABC…WXYZ",
      "0.92 EUR",
      "10.00 – 50.00 USDC",
      "70.00 USDC",
      "SEPA transfer, Wise",
      "30 min",
    ]) {
      expect(table.getByText(text)).toBeTruthy()
      expect(cards.getByText(text)).toBeTruthy()
    }
    expect(screen.queryByText("Your offer")).toBeNull()
  })

  it("marks the own offers, which cannot be accepted", async () => {
    get.mockResolvedValue({
      offers: [offerResponse({ isOwn: true })],
      nextCursor: null,
    })
    show("", () => null)
    expect(await screen.findAllByText("Your offer")).toHaveLength(2)
    expect(screen.queryByRole("button", { name: /^(Buy|Sell) / })).toBeNull()
  })

  it("has nothing to accept for who cannot trade", async () => {
    show()
    await screen.findAllByText("Ana")
    expect(screen.queryByRole("button", { name: /^(Buy|Sell) / })).toBeNull()
  })

  it("opens an offer, keeps it open if it leaves the market, and reads the list again", async () => {
    show("", ({ id }, onClose) => (
      <button onClick={onClose}>Accepting {id}</button>
    ))
    const name = "Buy USDC: Ana, 0.92 EUR"
    const [button] = await screen.findAllByRole("button", { name })
    if (button) fireEvent.click(button)
    get.mockResolvedValue({ offers: [], nextCursor: null })
    fireEvent.click(screen.getByRole("radio", { name: "Sell" }))
    await screen.findByText("No offers yet")

    const calls = get.mock.calls.length
    fireEvent.click(screen.getByText("Accepting o1"))
    expect(screen.queryByText("Accepting o1")).toBeNull()
    await waitFor(() => expect(get.mock.calls.length).toBe(calls + 1))
  })

  it("reads the filters of the address, and ignores the wrong ones", async () => {
    show("?tab=sell&currency=USD&method=CASH&amount=25")
    await screen.findAllByText("Ana")

    expect(lastPath()).toBe("/api/offers?direction=BUY&currency=USD&amount=25")
    expect(screen.getByRole("button", { name: "Currency: US dollar" }))
    expect(
      screen.getByLabelText<HTMLInputElement>("Amount in USDC").value
    ).toBe("25")
  })

  it("keeps the filters in the address, and drops a method of another currency", async () => {
    show()
    await screen.findAllByText("Ana")
    await choose(/^Method/, "SEPA transfer")
    await waitFor(() => expect(window.location.search).toBe("?method=SEPA"))

    await choose(/^Currency/, "Euro")
    await waitFor(() =>
      expect(window.location.search).toBe("?method=SEPA&currency=EUR")
    )
    await choose(/^Currency/, "US dollar")
    await waitFor(() => expect(window.location.search).toBe("?currency=USD"))
    expect(lastPath()).toBe("/api/offers?direction=SELL&currency=USD")
  })

  it("asks once the person stops typing the amount, and never with a wrong one", async () => {
    show()
    await screen.findAllByText("Ana")
    vi.useFakeTimers()
    const input = screen.getByLabelText<HTMLInputElement>("Amount in USDC")
    const type = (value: string) =>
      fireEvent.change(input, { target: { value } })

    type("2")
    type("25")
    act(() => vi.advanceTimersByTime(399))
    expect(window.location.search).toBe("")
    act(() => vi.advanceTimersByTime(1))
    expect(window.location.search).toBe("?amount=25")

    type("25,5")
    act(() => vi.advanceTimersByTime(400))
    expect(window.location.search).toBe("")
    expect(screen.getByText("Enter an amount above 0, like 25.5")).toBeTruthy()

    type("30")
    act(() => vi.advanceTimersByTime(400))
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }))
    expect(window.location.search).toBe("")
    expect(
      screen.getByLabelText<HTMLInputElement>("Amount in USDC").value
    ).toBe("")
  })

  it("adds the next page to the list", async () => {
    get.mockImplementation(async (path) =>
      path.includes("cursor=o1")
        ? {
            offers: [
              offerResponse({
                id: "o2",
                author: { displayName: "Luis", shortAddress: "GDEF…WXYZ" },
              }),
            ],
            nextCursor: null,
          }
        : { offers: [offerResponse()], nextCursor: "o1" }
    )
    show()
    fireEvent.click(await screen.findByRole("button", { name: "Load more" }))

    await screen.findAllByText("Luis")
    expect(screen.getAllByText("Ana")).toHaveLength(2)
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull()
  })

  it("keeps the list when the next page fails, and says so", async () => {
    get.mockImplementation(async (path) => {
      if (path.includes("cursor=")) {
        throw new HttpError("Internal", { kind: "network", status: null })
      }
      return { offers: [offerResponse()], nextCursor: "o1" }
    })
    show()
    fireEvent.click(await screen.findByRole("button", { name: "Load more" }))

    await screen.findByText("We could not load more offers")
    expect(screen.getAllByText("Ana")).toHaveLength(2)
    expect(screen.getByRole("button", { name: "Load more" })).toBeTruthy()
  })

  it("says when there is nothing, with and without filters", async () => {
    get.mockResolvedValue({ offers: [], nextCursor: null })
    show()
    await screen.findByText("No offers yet")
    cleanup()
    show("?currency=EUR")
    await screen.findByText("No offers with these filters")
  })

  it("offers to try again when the server does not answer", async () => {
    get.mockRejectedValueOnce(
      new HttpError("Internal", { kind: "network", status: null })
    )
    show()
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }))
    await screen.findAllByText("Ana")
  })
})
