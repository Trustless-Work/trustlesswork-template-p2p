// @vitest-environment happy-dom
import { act, cleanup, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { createWrapper } from "@/hooks/testing/wallet"
import { http, HttpError } from "@/lib/http"

import { DeadlineView } from "@/features/cancellation/views/deadline-view"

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
      cancel="cancel slot"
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

  it("F-05 actions are the payment slot, not pending ones; cancel is the cancellation's slot", async () => {
    const text = await showWith({
      state: "IN_CUSTODY",
      actions: ["PAYMENT_NOTICE", "BUYER_CANCELLATION", "PARTY_DISPUTE"],
    })
    expect(text).not.toContain("I have paid")
    expect(text).toContain("Cancelcancel slot")
    expect(text).not.toContain("feature F-06")
    expect(text).toContain("Open disputeNot built yet: feature F-07")
  })

  it("lists the actions that the server allows", async () => {
    const text = await showWith({
      role: "seller",
      actions: ["DEPOSIT_VERIFIED", "SELLER_CANCELLATION"],
    })
    // The deposit is the custody slot now, not a pending action.
    expect(text).not.toContain("DepositNot built yet")
    expect(text).toContain("Cancelcancel slot")
    cleanup()
    await showWith({ actions: [] })
    expect(screen.queryByText("You can")).toBeNull()
  })

  it.each([
    ["BUYER_CANCELLATION", "BUYER", "Cancelled by the buyer"],
    ["SELLER_CANCELLATION", "SELLER", "Cancelled by the seller"],
    ["DEPOSIT_TIMEOUT", "PLATFORM", "Cancelled: no deposit in time"],
    ["PAYMENT_TIMEOUT", "PLATFORM", "Cancelled: not paid in time"],
    ["ARBITER_FOR_SELLER", "ARBITER", "Cancelled by the arbiter"],
  ])(
    "FR-036: %s says who or what cancelled it",
    async (reason, actorRole, title) => {
      const text = await showWith({
        state: "CANCELLED",
        deadlineAt: null,
        actions: [],
        history: [
          historyEntry(),
          historyEntry({
            sequence: 1,
            toState: "CANCELLED",
            reason,
            actorRole,
          }),
        ],
      })
      expect(screen.getAllByText(title).length).toBeGreaterThan(0)
      expect(text).toContain(`${title}No funds moved.`)
    }
  )

  it("FR-036: a return links its transaction and states no estimate; without money rows, no amount", async () => {
    const text = await showWith({
      state: "CANCELLED",
      deadlineAt: null,
      actions: [],
      history: [
        historyEntry(),
        ...custody,
        historyEntry({
          sequence: 2,
          toState: "CANCELLED",
          reason: "BUYER_CANCELLATION",
          actorRole: "BUYER",
          txHash: HASH,
        }),
      ],
    })
    const step = screen
      .getAllByRole("status")
      .find(({ textContent }) => textContent?.includes("Cancelled by"))
    expect(step?.textContent).toBe(
      "Cancelled by the buyerThe USDC in escrow returned to the seller, minus the Trustless Work fee and the platform fee."
    )
    expect(text).not.toContain("About")
    // The amounts are the result's, from the money rows, in the payment slot.
    expect(text).toContain("Resultpayment area")
    expect(
      screen
        .getByRole("link", { name: /View the transaction/ })
        .getAttribute("href")
    ).toBe(`https://stellar.expert/explorer/testnet/tx/${HASH}`)
  })

  it.each([
    [
      "buyer",
      "Do not pay the seller: the order is being cancelled. The USDC in escrow goes back to the seller, minus fees.",
    ],
    [
      "seller",
      "The USDC in escrow goes back to you, minus the Trustless Work fee and the platform fee.",
    ],
  ])(
    "FR-035: while funds return the %s sees Returning funds and no action, countdown or deposit",
    async (role, part) => {
      const text = await showWith({
        state: "IN_CUSTODY",
        role,
        isSettling: true,
        actions: ["BUYER_CANCELLATION", "PARTY_DISPUTE"],
      })
      expect(screen.getByText("Returning funds")).toBeTruthy()
      expect(text).toContain(part)
      expect(screen.queryByText("You can")).toBeNull()
      expect(screen.queryByRole("timer")).toBeNull()
    }
  )

  it("FR-036: a cancelled order that keeps its intent says who cancelled it, not Returning funds", async () => {
    await showWith({
      state: "CANCELLED",
      isSettling: true,
      deadlineAt: null,
      actions: [],
      history: [
        historyEntry(),
        historyEntry({
          sequence: 1,
          toState: "CANCELLED",
          reason: "SELLER_CANCELLATION",
          actorRole: "SELLER",
        }),
      ],
    })
    expect(screen.queryByText("Returning funds")).toBeNull()
    expect(
      screen.getAllByText("Cancelled by the seller").length
    ).toBeGreaterThan(0)
  })

  it("FR-035, FR-011: a cancellation accepted before the deposit hides the deposit", async () => {
    const text = await showWith({
      state: "CREATED",
      role: "seller",
      isSettling: true,
    })
    expect(text).toContain("Any USDC in escrow goes back to you")
    expect(text).not.toContain("custody area")
  })

  it("FR-036: a dispute opened by time says so; a party's dispute does not", async () => {
    const disputed = (reason: string, actorRole: string) => [
      historyEntry(),
      historyEntry({ sequence: 1, toState: "IN_DISPUTE", reason, actorRole }),
    ]
    await showWith({
      state: "IN_DISPUTE",
      role: "seller",
      deadlineAt: null,
      actions: [],
      history: disputed("CONFIRMATION_TIMEOUT", "PLATFORM"),
    })
    expect(
      screen.getAllByText("In dispute: not confirmed in time").length
    ).toBe(2)
    cleanup()
    await showWith({
      state: "IN_DISPUTE",
      deadlineAt: null,
      actions: [],
      history: disputed("PARTY_DISPUTE", "BUYER"),
    })
    expect(screen.getByText("Wait for the arbiter")).toBeTruthy()
    expect(screen.queryByText("In dispute: not confirmed in time")).toBeNull()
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

  it.each([
    [
      "CREATED",
      "seller",
      "The time to deposit is over",
      "The platform is closing the order: it is cancelled.",
    ],
    [
      "IN_CUSTODY",
      "buyer",
      "The time to pay is over",
      "returns to the seller, minus fees. Do not pay now.",
    ],
    [
      "IN_CUSTODY",
      "seller",
      "The time to pay is over",
      "your USDC returns to you, minus fees.",
    ],
    [
      "PAYMENT_MARKED",
      "buyer",
      "The time to confirm is over",
      "The platform is sending the order to dispute.",
    ],
  ])(
    "FR-033: at zero in %s the %s reads that the platform closes it, and cannot cancel",
    async (state, role, title, part) => {
      const text = await showWith({
        state,
        role,
        deadlineAt: new Date(Date.now() - 1_000).toISOString(),
        actions: ["BUYER_CANCELLATION", "SELLER_CANCELLATION", "PARTY_DISPUTE"],
      })
      expect(screen.getByText(title)).toBeTruthy()
      expect(text).toContain(part)
      expect(text).not.toContain("cancel slot")
      // A dispute in PAYMENT_MARKED is still allowed after its deadline (OD-B25).
      expect(text).toContain("Open dispute")
    }
  )

  it("SC-007: with the notice, the room speaks at most twice per deadline: the warning and the end", async () => {
    vi.useFakeTimers({ now: new Date("2027-01-01T12:00:00.000Z") })
    // Read again every 5 s, each time with the server's time of that reading.
    get.mockImplementation(async () =>
      orderDetailResponse({
        role: "seller",
        now: new Date().toISOString(),
        deadlineAt: "2027-01-01T12:06:00.000Z",
      })
    )
    render(
      <OrderRoomView
        id="o1"
        custody="custody area"
        payment="payment area"
        chat="chat area"
        escrow="escrow area"
        evidence="evidence area"
        deadline={<DeadlineView orderId="o1" />}
      />,
      { wrapper: createWrapper() }
    )
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(
      screen.getByText(
        "If the USDC is not deposited in time, the order is cancelled."
      )
    ).toBeTruthy()

    const regions = () => [
      ...document.querySelectorAll("[role=status], [role=alert], [aria-live]"),
    ]
    const heard: string[] = []
    const last = new Map(regions().map((node) => [node, node.textContent]))
    for (let second = 0; second < 7 * 60; second += 1) {
      await act(() => vi.advanceTimersByTimeAsync(1_000))
      for (const node of regions()) {
        const text = node.textContent ?? ""
        if (last.get(node) !== text && text) heard.push(text)
        last.set(node, text)
      }
    }
    expect(heard).toHaveLength(2)
    expect(heard[0]).toContain("less than 5 minutes left")
    expect(heard[1]).toContain("The time to deposit is over")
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
