// @vitest-environment happy-dom
import { act, cleanup, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { createWrapper } from "@/hooks/testing/wallet"
import { http, HttpError } from "@/lib/http"

import { historyEntry, orderDetailResponse } from "../testing/orders"
import { OrderRoomView } from "./order-room-view"

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }))

const get = vi.spyOn(http, "get")
const HASH = "ab".repeat(32)

const show = () =>
  render(
    <OrderRoomView
      id="o1"
      custody="custody area"
      payment="payment area"
      chat="chat area"
      escrow="escrow area"
      evidence="evidence area"
    />,
    {
      wrapper: createWrapper(),
    }
  )

async function showWith(overrides: Record<string, unknown>) {
  get.mockResolvedValue(orderDetailResponse(overrides))
  show()
  await screen.findByText("What comes next")
  return document.body.textContent ?? ""
}

beforeEach(() => {
  vi.resetAllMocks()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const custody = [historyEntry({ sequence: 1, toState: "IN_CUSTODY" })]

describe("order room", () => {
  it.each([
    ["CREATED", "buyer", "Awaiting deposit", "Wait for the deposit"],
    ["CREATED", "seller", "Awaiting deposit", "Deposit 50.00 USDC"],
    ["IN_CUSTODY", "buyer", "In custody", "Pay 46.00 EUR"],
    ["IN_CUSTODY", "seller", "In custody", "Wait for the payment"],
    ["PAYMENT_MARKED", "buyer", "Payment marked", "Wait for the confirmation"],
    ["PAYMENT_MARKED", "seller", "Payment marked", "Check your own account"],
    ["IN_DISPUTE", "buyer", "In dispute", "Wait for the arbiter"],
    ["IN_DISPUTE", "seller", "In dispute", "Wait for the arbiter"],
    ["IN_DISPUTE", "arbiter", "In dispute", "Decide this dispute"],
    ["COMPLETED", "buyer", "Completed", "You received the escrow"],
    ["COMPLETED", "seller", "Completed", "Trade completed"],
    ["CANCELLED", "buyer", "Cancelled", "Order cancelled"],
    ["CANCELLED", "seller", "Cancelled", "Order cancelled"],
  ])("in %s tells the %s what comes next", async (state, role, chip, title) => {
    await showWith({ state, role, actions: [] })
    expect(screen.getByText(chip)).toBeTruthy()
    expect(screen.getByText(title)).toBeTruthy()
  })

  it("shows conditions, both fees, history with transaction, and the areas of others", async () => {
    const text = await showWith({
      history: [
        historyEntry(),
        historyEntry({
          sequence: 1,
          toState: "IN_CUSTODY",
          actorRole: "SELLER",
          reason: "DEPOSIT_VERIFIED",
          txHash: HASH,
        }),
      ],
    })
    for (const part of [
      "Buyer (you)GBUY…WXYZ",
      "SellerAna · GABC…WXYZ",
      "In escrow50.00 USDC",
      "Price0.92 EUR",
      "The buyer pays46.00 EUR",
      "Trustless Work fee, 0.3 %0.15 USDC",
      "Platform fee, 1 %0.50 USDC",
      "The buyer receives, estimated49.35 USDC",
      "Both fees also apply if the USDC returns to the seller",
      "Offer acceptedBuyer (you)",
      "Deposit verified in escrowSeller ·",
      "chat area",
      "escrow area",
      "Evidenceevidence area",
    ]) {
      expect(text).toContain(part)
    }
    expect(
      screen
        .getByRole("link", { name: /View transaction/ })
        .getAttribute("href")
    ).toBe(`https://stellar.expert/explorer/testnet/tx/${HASH}`)
  })

  it.each([
    ["CREATED", "seller", true],
    ["CREATED", "buyer", true],
    ["IN_CUSTODY", "seller", false],
    ["IN_DISPUTE", "arbiter", false],
  ])("in %s the %s sees the deposit slot: %s", async (state, role, shown) => {
    const text = await showWith({ state, role })
    expect(text.includes("Depositcustody area")).toBe(shown)
  })

  it.each([
    ["CREATED", "buyer", null],
    ["IN_CUSTODY", "buyer", "Payment"],
    ["IN_CUSTODY", "seller", "Payment"],
    ["PAYMENT_MARKED", "seller", "Payment"],
    ["IN_DISPUTE", "buyer", "Payment"],
    ["IN_DISPUTE", "arbiter", null],
    ["COMPLETED", "buyer", "Result"],
    ["COMPLETED", "arbiter", "Result"],
    ["CANCELLED", "seller", null],
  ])(
    "in %s the %s sees the payment slot as: %s",
    async (state, role, title) => {
      const text = await showWith({ state, role, actions: [] })
      expect(text.includes("payment area")).toBe(title !== null)
      if (title) expect(text).toContain(`${title}payment area`)
    }
  )

  it("OD-B19: a held order says so, without a countdown or an action", async () => {
    const text = await showWith({
      state: "IN_CUSTODY",
      isHeld: true,
      actions: [],
    })
    expect(text).toContain("On hold for review")
    // OD-B20: no limit acts while held; the clock goes on, and no extra time is promised.
    expect(text).toContain("no time limit takes effect while it is held")
    expect(text).toContain(
      "The clock keeps running: once the hold is lifted, the usual time limits apply again."
    )
    expect(text).not.toContain("no time limit runs")
    expect(screen.queryByRole("timer")).toBeNull()
    expect(screen.queryByText("You can")).toBeNull()
  })

  it("a completed order states no amount: the result has the real ones", async () => {
    for (const role of ["buyer", "seller"]) {
      cleanup()
      await showWith({ state: "COMPLETED", role, actions: [] })
      const step = screen
        .getAllByRole("status")
        .find(({ textContent }) => textContent?.includes("The result shows"))
      expect(step?.textContent).not.toMatch(/About|\d/)
    }
  })

  it("FR-005: the paying buyer sees one countdown, in the payment area; the seller sees it here", async () => {
    const deadlineAt = new Date(Date.now() + 600_000).toISOString()
    await showWith({ state: "IN_CUSTODY", role: "buyer", deadlineAt })
    expect(screen.queryByRole("timer")).toBeNull()
    cleanup()
    await showWith({ state: "IN_CUSTODY", role: "seller", deadlineAt })
    expect(screen.getByRole("timer")).toBeTruthy()
    cleanup()
    await showWith({ state: "PAYMENT_MARKED", role: "buyer", deadlineAt })
    expect(screen.getByRole("timer")).toBeTruthy()
  })

  it("F-05 actions are the payment slot, not pending ones", async () => {
    const text = await showWith({
      state: "IN_CUSTODY",
      actions: ["PAYMENT_NOTICE", "BUYER_CANCELLATION", "PARTY_DISPUTE"],
    })
    expect(text).not.toContain("I have paid")
    expect(text).toContain("CancelNot built yet: feature F-06")
    expect(text).toContain("Open disputeNot built yet: feature F-07")
  })

  it("lists the actions that the server allows", async () => {
    const text = await showWith({
      role: "seller",
      actions: ["DEPOSIT_VERIFIED", "SELLER_CANCELLATION"],
    })
    // The deposit is the custody slot now, not a pending action.
    expect(text).not.toContain("DepositNot built yet")
    expect(text).toContain("CancelNot built yet: feature F-06")
    cleanup()
    await showWith({ actions: [] })
    expect(screen.queryByText("You can")).toBeNull()
  })

  it("explains a cancellation, with and without custody", async () => {
    expect(await showWith({ state: "CANCELLED" })).toContain(
      "there was nothing to return"
    )
    cleanup()
    expect(await showWith({ state: "CANCELLED", history: custody })).toContain(
      "About 49.35 USDC returned to the seller"
    )
    cleanup()
    expect(await showWith({ state: "IN_CUSTODY", isSettling: true })).toContain(
      "The order is being cancelled"
    )
  })

  it("counts with the clock of the server, not with the one of the device", async () => {
    vi.useFakeTimers({ now: new Date("2031-05-05T00:00:00.000Z") })
    get.mockResolvedValue(
      orderDetailResponse({
        now: "2026-12-23T10:00:00.000Z",
        deadlineAt: "2026-12-23T10:00:03.000Z",
      })
    )
    show()
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(screen.getByRole("timer").textContent).toBe("00:03")

    await act(() => vi.advanceTimersByTimeAsync(2_000))
    expect(screen.getByRole("timer").textContent).toBe("00:01")
    await act(() => vi.advanceTimersByTimeAsync(1_000))
    expect(screen.getByText("Time is up")).toBeTruthy()
    expect(screen.getByText("The time to deposit is over")).toBeTruthy()
  })

  it("shows a change without a reload, and stops asking at the end", async () => {
    vi.useFakeTimers()
    get.mockResolvedValueOnce(orderDetailResponse())
    get.mockResolvedValue(
      orderDetailResponse({ state: "COMPLETED", deadlineAt: null })
    )
    show()
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(screen.getByText("Awaiting deposit")).toBeTruthy()

    await act(() => vi.advanceTimersByTimeAsync(5_100))
    expect(screen.getByText("Completed")).toBeTruthy()
    await act(() => vi.advanceTimersByTimeAsync(20_000))
    expect(get).toHaveBeenCalledTimes(2)
  })

  it("keeps the order when a refresh fails, and says so", async () => {
    vi.useFakeTimers()
    get.mockResolvedValueOnce(orderDetailResponse())
    get.mockRejectedValue(new HttpError("x", { kind: "network", status: null }))
    show()
    await act(() => vi.advanceTimersByTimeAsync(0))
    await act(() => vi.advanceTimersByTimeAsync(5_100))
    expect(
      screen.getByText("We could not read the latest changes")
    ).toBeTruthy()
    expect(screen.getByText("Awaiting deposit")).toBeTruthy()
  })

  it("says that an order does not exist, and stops asking", async () => {
    vi.useFakeTimers()
    get.mockRejectedValue(
      new HttpError("x", { kind: "not_found", status: 404 })
    )
    show()
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(screen.getByText("This order does not exist")).toBeTruthy()
    await act(() => vi.advanceTimersByTimeAsync(20_000))
    expect(get).toHaveBeenCalledOnce()
  })
})
