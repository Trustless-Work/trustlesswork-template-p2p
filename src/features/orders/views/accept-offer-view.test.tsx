// @vitest-environment happy-dom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { createWrapper } from "@/hooks/testing/wallet"
import { http, HttpError } from "@/lib/http"

import { offerToAccept } from "../testing/orders"
import { AcceptOfferView } from "./accept-offer-view"

const push = vi.fn()
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }))

const get = vi.spyOn(http, "get")
const post = vi.spyOn(http, "post")
const onClose = vi.fn()
const FEES = { protocolFeePercent: "0.3", platformFeePercent: "1" }
const ACCOUNT = {
  id: "a1",
  methodCode: "SEPA",
  fiatCurrency: "EUR",
  label: "Savings",
  maskedValue: "•••• 3000",
}

function show(overrides: Parameters<typeof offerToAccept>[0] = {}) {
  return render(
    <AcceptOfferView
      offer={offerToAccept(overrides)}
      fees={FEES}
      onClose={onClose}
    />,
    { wrapper: createWrapper() }
  )
}

const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
const confirm = () =>
  fireEvent.click(screen.getByRole("button", { name: "Confirm order" }))
const text = () => screen.getByRole("dialog").textContent ?? ""

beforeEach(() => {
  vi.resetAllMocks()
  get.mockResolvedValue({ accounts: [ACCOUNT] })
  post.mockResolvedValue({ id: "o1" })
})
afterEach(cleanup)

describe("accepting a sell offer", () => {
  it("BR-07, OD-B12: shows every condition before confirming", () => {
    show()
    type("Amount in USDC", "25")

    for (const part of [
      "Buy USDC",
      "GABC…WXYZ",
      "Price0.92 EUR",
      "You pay23.00 EUR",
      "Payment methodSEPA transfer",
      "The seller deposits25.00 USDC",
      "Trustless Work fee, 0.3 %0.075 USDC",
      "Platform fee, 1 %0.25 USDC",
      "You receive, estimated24.675 USDC",
      "Time to pay30 min",
      "Both fees also apply if the USDC returns to the seller",
      "The seller deposits the USDC in escrow, within 15 min",
      "You pay the seller, outside this app, within 30 min",
      "The seller confirms, and the escrow is released to you, within 60 min",
    ]) {
      expect(text()).toContain(part)
    }
  })

  it("sends what was shown, once, and opens the order", async () => {
    show()
    type("Amount in USDC", "25")
    confirm()

    await waitFor(() => expect(push).toHaveBeenCalledWith("/orders/o1"))
    expect(post).toHaveBeenCalledExactlyOnceWith("/api/offers/offer-1/orders", {
      idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/),
      assetAmount: "25",
      paymentMethodCode: "SEPA",
      paymentAccountId: null,
      platformFeePercent: "1",
    })
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "Creating…" })
        .disabled
    ).toBe(true)
  })

  it("takes the amount in fiat, and empties it when the unit changes", async () => {
    show()
    type("Amount in USDC", "25")
    fireEvent.click(screen.getByRole("radio", { name: "EUR" }))
    expect(screen.getByLabelText<HTMLInputElement>("Amount in EUR").value).toBe(
      ""
    )
    expect(text()).toContain("Between 9.20 EUR and 36.80 EUR")

    type("Amount in EUR", "10")
    confirm()
    await waitFor(() => expect(post).toHaveBeenCalled())
    expect(post.mock.lastCall?.[1]).toMatchObject({ assetAmount: "10.8695652" })
  })

  it("does not send an amount outside what is left", async () => {
    show()
    type("Amount in USDC", "41")
    confirm()
    await screen.findByText("Enter between 10.00 USDC and 40.00 USDC")
    expect(post).not.toHaveBeenCalled()
  })

  it("asks how to pay when there are several methods", async () => {
    show({ methodCodes: ["SEPA", "WISE"] })
    type("Amount in USDC", "25")
    confirm()
    await screen.findByText("Choose how you pay")
    expect(post).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole("radio", { name: "Wise" }))
    confirm()
    await waitFor(() => expect(post).toHaveBeenCalled())
    expect(post.mock.lastCall?.[1]).toMatchObject({ paymentMethodCode: "WISE" })
  })

  it("says that the offer ran out, and tries again with the same key", async () => {
    post.mockRejectedValueOnce(
      new HttpError("x", {
        kind: "conflict",
        status: 409,
        code: "NOT_ENOUGH_LIQUIDITY",
      })
    )
    show()
    type("Amount in USDC", "25")
    confirm()
    await screen.findByText("This offer has less left")
    expect(push).not.toHaveBeenCalled()

    confirm()
    await waitFor(() => expect(push).toHaveBeenCalled())
    const keys = post.mock.calls.map(
      ([, body]) => (body as { idempotencyKey: string }).idempotencyKey
    )
    expect(new Set(keys).size).toBe(1)
  })

  it("closes", () => {
    show()
    fireEvent.click(screen.getByRole("button", { name: "Close" }))
    expect(onClose).toHaveBeenCalledOnce()
  })
})

describe("accepting a buy offer", () => {
  it("sells, and asks where to be paid", async () => {
    show({ direction: "BUY", methodCodes: ["SEPA", "WISE"] })
    await screen.findByRole("radio", { name: /Savings/ })
    type("Amount in USDC", "25")
    confirm()
    await screen.findByText("Choose where you are paid")

    fireEvent.click(screen.getByRole("radio", { name: /Savings/ }))
    expect(text()).toContain("You deposit25.00 USDC")
    expect(text()).toContain("You deposit the USDC in escrow")
    confirm()
    await waitFor(() => expect(post).toHaveBeenCalled())
    expect(post.mock.lastCall?.[1]).toMatchObject({
      paymentMethodCode: "SEPA",
      paymentAccountId: "a1",
    })
  })

  it("asks for an account when none fits the offer", async () => {
    get.mockResolvedValue({
      accounts: [
        { ...ACCOUNT, fiatCurrency: "USD" },
        { ...ACCOUNT, id: "a2", methodCode: "BIZUM" },
      ],
    })
    show({ direction: "BUY" })
    await screen.findByText("Add a payment account first")
    expect(screen.queryByRole("radio", { name: /Savings/ })).toBeNull()
  })
})

describe("the buyer pause (F-06, OD-B24)", () => {
  const ME = "/api/me"
  const until = (ms: number) => new Date(Date.now() + ms).toISOString()
  const withPause = (buyerPausedUntil: unknown) =>
    get.mockImplementation(async (path) =>
      path === ME
        ? { id: "u1", walletAddress: "GB", isArbiter: false, buyerPausedUntil }
        : { accounts: [ACCOUNT] }
    )
  const localTime = (iso: string) =>
    new Intl.DateTimeFormat("en", {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(iso))
  const confirmButton = () =>
    screen.getByRole("button", { name: "Confirm order" }) as HTMLButtonElement

  afterEach(() => vi.useRealTimers())

  it("FR-012: says until when in local time, and the button cannot confirm", async () => {
    const end = until(3_600_000)
    withPause(end)
    show()
    await screen.findByText("You cannot buy for now")
    expect(text()).toContain(
      `You cancelled or let time run out on 3 orders in 24 hours. You can buy again after ${localTime(end)}.`
    )
    expect(confirmButton().disabled).toBe(true)
    fireEvent.click(confirmButton())
    expect(post).not.toHaveBeenCalled()
  })

  it("FR-012: ends by itself at its time", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    withPause(until(2_000))
    show()
    await screen.findByText("You cannot buy for now")
    await act(() => vi.advanceTimersByTimeAsync(2_000))
    expect(screen.queryByText("You cannot buy for now")).toBeNull()
    expect(confirmButton().disabled).toBe(false)
  })

  it.each([
    ["no pause", null],
    ["a server without the field", undefined],
    ["a pause already over", new Date(Date.now() - 1_000).toISOString()],
  ])("offers the form with %s", async (_, value) => {
    withPause(value)
    show()
    await waitFor(() =>
      expect(get.mock.calls.some(([path]) => path === ME)).toBe(true)
    )
    await act(async () => {})
    expect(screen.queryByText("You cannot buy for now")).toBeNull()
    expect(confirmButton().disabled).toBe(false)
  })

  it("selling is never paused", async () => {
    withPause(until(3_600_000))
    show({ direction: "BUY" })
    await screen.findByRole("radio", { name: /Savings/ })
    expect(get.mock.calls.some(([path]) => path === ME)).toBe(false)
    expect(screen.queryByText("You cannot buy for now")).toBeNull()
  })

  it("FR-012: a BUYER_PAUSED answer shows the pause the same way", async () => {
    const end = until(3_600_000)
    withPause(null)
    post.mockRejectedValue(
      new HttpError("planted", {
        kind: "conflict",
        status: 409,
        code: "BUYER_PAUSED",
      })
    )
    show()
    await waitFor(() =>
      expect(get.mock.calls.some(([path]) => path === ME)).toBe(true)
    )
    withPause(end)
    type("Amount in USDC", "25")
    confirm()
    await screen.findByText("You cannot buy for now")
    expect(text()).toContain(`You can buy again after ${localTime(end)}.`)
    expect(confirmButton().disabled).toBe(true)
  })

  it("a BUYER_PAUSED answer without the end time says so plainly", async () => {
    withPause(undefined)
    post.mockRejectedValue(
      new HttpError("planted", {
        kind: "conflict",
        status: 409,
        code: "BUYER_PAUSED",
      })
    )
    show()
    type("Amount in USDC", "25")
    confirm()
    const alert = await screen.findByRole("alert")
    expect(alert.textContent).toContain("You cannot buy for now")
    expect(alert.textContent).toContain("You can buy again later.")
    expect(alert.textContent).not.toContain("planted")
  })
})
