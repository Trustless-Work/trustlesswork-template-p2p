// @vitest-environment happy-dom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { createWrapper } from "@/hooks/testing/wallet"
import { http, HttpError } from "@/lib/http"

import { offerResponse } from "../testing/offers"
import { OwnOffersView } from "./own-offers-view"

const get = vi.spyOn(http, "get")
const post = vi.spyOn(http, "post")
/** What the server has. */
let offers: ReturnType<typeof offerResponse>[]

const show = () => render(<OwnOffersView />, { wrapper: createWrapper() })
const button = (name: string | RegExp) =>
  screen.getByRole<HTMLButtonElement>("button", { name })
const WITHDRAW = "Withdraw: Sell USDC for EUR at 0.92 EUR"

beforeEach(() => {
  vi.resetAllMocks()
  offers = [offerResponse({ isOwn: true, orderCount: 2 })]
  get.mockImplementation(async () => ({
    offers: [...offers],
    nextCursor: null,
  }))
  post.mockImplementation(async () => {
    offers = [offerResponse({ situation: "WITHDRAWN", orderCount: 2 })]
    return null
  })
})

afterEach(cleanup)

describe("my offers", () => {
  it("shows the state, what is left and the orders of each one", async () => {
    offers.push(
      offerResponse({
        id: "o2",
        direction: "BUY",
        situation: "SOLD_OUT",
        availableAmount: "5",
      })
    )
    show()
    await screen.findByText("Sell USDC for EUR")
    expect(screen.getByText("Active")).toBeTruthy()
    expect(screen.getByText("70.00 USDC of 100.00 USDC")).toBeTruthy()
    expect(screen.getByText("Buy USDC for EUR")).toBeTruthy()
    expect(screen.getByText("Sold out")).toBeTruthy()
    expect(
      screen.getAllByText("Orders").map((each) => each.nextSibling?.textContent)
    ).toEqual(["2", "0"])
  })

  it("explains what happens to the orders, asks, and updates the list", async () => {
    show()
    fireEvent.click(await screen.findByRole("button", { name: WITHDRAW }))
    expect(screen.getByRole("status").textContent).toContain(
      "Its open orders continue"
    )
    expect(document.activeElement).toBe(button("Keep it"))
    expect(post).not.toHaveBeenCalled()

    fireEvent.click(button("Yes, withdraw"))
    await screen.findByText("Withdrawn")
    expect(post).toHaveBeenCalledWith("/api/offers/o1/withdraw")
    expect(screen.queryByRole("button", { name: /withdraw/i })).toBeNull()
    await waitFor(() =>
      expect(document.activeElement?.textContent).toBe("Sell USDC for EUR")
    )
  })

  it("keeps the offer, and returns the focus", async () => {
    show()
    fireEvent.click(await screen.findByRole("button", { name: WITHDRAW }))
    fireEvent.click(button("Keep it"))
    expect(post).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(button(WITHDRAW))
  })

  it("updates the list when another tab withdrew it before", async () => {
    post.mockImplementation(async () => {
      offers = [offerResponse({ situation: "WITHDRAWN" })]
      throw new HttpError("Internal", {
        kind: "conflict",
        status: 409,
        code: "OFFER_ALREADY_WITHDRAWN",
      })
    })
    show()
    fireEvent.click(await screen.findByRole("button", { name: WITHDRAW }))
    fireEvent.click(button("Yes, withdraw"))
    await screen.findByText("Withdrawn")
  })

  it("says when it fails, and lets try again", async () => {
    post.mockRejectedValue(
      new HttpError("Internal", { kind: "network", status: null })
    )
    show()
    fireEvent.click(await screen.findByRole("button", { name: WITHDRAW }))
    fireEvent.click(button("Yes, withdraw"))
    await screen.findByText("The server did not answer")
    expect(button("Yes, withdraw").disabled).toBe(false)
    expect(screen.queryByText("Internal")).toBeNull()
  })

  it("says when there are none", async () => {
    offers = []
    show()
    await screen.findByText("You have no offers")
  })
})
