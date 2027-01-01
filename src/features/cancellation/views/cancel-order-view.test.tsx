// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import {
  historyEntry,
  orderDetailResponse,
} from "@/features/orders/testing/orders"
import { http, HttpError } from "@/lib/http"
import { orderQueryKeys } from "@/lib/query-keys"

import { CancelOrderView } from "./cancel-order-view"

const post = vi.spyOn(http, "post")
const CANCEL = "/api/orders/o1/cancel"
const DECLARATION = "I have not sent any money to the seller for this order."
const CUSTODY = {
  state: "IN_CUSTODY",
  role: "buyer",
  actions: ["PAYMENT_NOTICE", "BUYER_CANCELLATION"],
  history: [
    historyEntry(),
    historyEntry({ sequence: 1, toState: "IN_CUSTODY" }),
  ],
}
const CREATED_SELLER = { role: "seller", actions: ["SELLER_CANCELLATION"] }

let client: QueryClient

function setOrder(overrides: Record<string, unknown>) {
  act(() => {
    client.setQueryData(orderQueryKeys.detail("o1"), {
      ...orderDetailResponse(overrides),
      clockOffset: 0,
    })
  })
}

function show(overrides: Record<string, unknown> = {}) {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const invalidate = vi.spyOn(client, "invalidateQueries")
  setOrder(overrides)
  render(
    <QueryClientProvider client={client}>
      <CancelOrderView orderId="o1" />
    </QueryClientProvider>
  )
  return { invalidate }
}

const open = () =>
  fireEvent.click(screen.getByRole("button", { name: "Cancel order" }))
const dialog = () => screen.getByRole("dialog")
const send = () =>
  fireEvent.click(
    screen
      .getAllByRole("button", { name: /Cancel order|Cancelling/ })
      .find((button) => dialog().contains(button)) as HTMLElement
  )
const sendButton = () =>
  screen
    .getAllByRole("button", { name: /Cancel order|Cancelling/ })
    .find((button) => dialog().contains(button)) as HTMLButtonElement
const declaration = () => screen.getByRole("checkbox", { name: DECLARATION })
const isChecked = () => declaration().getAttribute("aria-checked") === "true"
/** As people do: happy-dom sends a click on the box twice, once more through its label. */
const tick = () => fireEvent.click(screen.getByText(DECLARATION))
const refused = (code: string, status = 409) =>
  new HttpError("planted server text", {
    kind: status === 503 ? "server" : "conflict",
    status,
    code,
  })

beforeEach(() => {
  vi.resetAllMocks()
  post.mockResolvedValue({ state: "IN_CUSTODY", isSettling: true })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe("CancelOrderView", () => {
  it.each([
    ["the server does not allow it", { actions: ["PAYMENT_NOTICE"] }],
    ["the order is held", { ...CUSTODY, isHeld: true }],
    ["the order is being closed", { ...CUSTODY, isSettling: true }],
    [
      "the time is up",
      { ...CUSTODY, deadlineAt: new Date(Date.now() - 1_000).toISOString() },
    ],
  ])("offers no cancel when %s", (_, overrides) => {
    show(overrides)
    expect(screen.queryByRole("button", { name: "Cancel order" })).toBeNull()
  })

  it("FR-031: the buyer's box starts unticked each time, and sends only once ticked", async () => {
    show(CUSTODY)
    open()
    expect(dialog().textContent).toContain(DECLARATION)
    expect(isChecked()).toBe(false)
    expect(sendButton().disabled).toBe(true)
    fireEvent.submit(sendButton().closest("form") as HTMLFormElement)
    expect(post).not.toHaveBeenCalled()

    tick()
    expect(isChecked()).toBe(true)
    expect(sendButton().disabled).toBe(false)

    // Closed and opened again: unticked again.
    fireEvent.click(screen.getByRole("button", { name: "Close" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    open()
    expect(isChecked()).toBe(false)
    expect(sendButton().disabled).toBe(true)
  })

  it("FR-031: sends the declaration the buyer ticked, once, whatever the clicks", async () => {
    let answer: (value: unknown) => void = () => {}
    post.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    show(CUSTODY)
    open()
    tick()
    send()
    send()
    fireEvent.submit(sendButton().closest("form") as HTMLFormElement)
    await act(async () => {})

    expect(post).toHaveBeenCalledTimes(1)
    expect(post).toHaveBeenCalledWith(CANCEL, {
      declaration: { accepted: true, textVersion: "v1" },
    })
    expect(sendButton().textContent).toBe("Cancelling…")
    expect(sendButton().disabled).toBe(true)
    await act(async () => answer({ state: "IN_CUSTODY", isSettling: true }))
  })

  it("FR-031: the seller in CREATED has no declaration and sends an empty body", async () => {
    post.mockResolvedValue({ state: "CANCELLED", isSettling: false })
    show(CREATED_SELLER)
    open()
    expect(screen.queryByRole("checkbox")).toBeNull()
    expect(sendButton().disabled).toBe(false)
    send()
    await waitFor(() => expect(post).toHaveBeenCalledWith(CANCEL, {}))
  })

  it("FR-032: in custody, the fees with the order's own percentages and the server's estimate", () => {
    show({
      ...CUSTODY,
      assetAmount: "1",
      protocolFeePercent: "0.3",
      platformFeePercent: "1",
      protocolFee: "0.003",
      platformFee: "0.01",
      estimatedNetAmount: "0.987",
    })
    open()
    const text = dialog().textContent ?? ""
    for (const part of [
      "The 1.00 USDC in escrow returns to the seller, minus the Trustless Work fee and the platform fee.",
      "In escrow1.00 USDC",
      "Trustless Work fee, 0.3 %0.003 USDC",
      "Platform fee, 1 %0.01 USDC",
      "The seller gets back, estimated0.987 USDC",
    ]) {
      expect(text).toContain(part)
    }
    expect(text).not.toContain("No deposit is in custody")
  })

  it.each([
    ["buyer", { actions: ["BUYER_CANCELLATION"] }],
    ["seller", CREATED_SELLER],
  ])(
    "FR-032: before the deposit the %s reads only what is always true",
    (_, overrides) => {
      show(overrides)
      open()
      const text = dialog().textContent ?? ""
      // A partial deposit from outside the app cannot be known here (contract §4).
      expect(text).toContain(
        "No deposit is in custody. If any USDC reached the escrow, it returns to the seller, minus fees."
      )
      expect(text).not.toContain("No funds move")
      expect(text).not.toContain("Trustless Work fee")
    }
  )

  it("an error keeps the dialog open with its text, and the order is not asked again", async () => {
    post.mockRejectedValue(refused("DEADLINE_PASSED"))
    const { invalidate } = show(CUSTODY)
    open()
    tick()
    send()

    const alert = await screen.findByRole("alert")
    expect(alert.textContent).toContain("The time of this step is over")
    expect(alert.textContent).not.toContain("planted")
    expect(screen.getByRole("dialog")).toBeTruthy()
    expect(isChecked()).toBe(true)
    expect(invalidate).not.toHaveBeenCalled()

    // It can be tried again, once.
    post.mockResolvedValue({ state: "IN_CUSTODY", isSettling: true })
    send()
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2))
  })

  it.each([
    ["SETTLEMENT_UNAVAILABLE", 503, "Cancellation is unavailable right now"],
    ["TRANSACTION_IN_FLIGHT", 409, "A transaction of this order is on its way"],
    ["ACTOR_NOT_ALLOWED", 403, "You cannot cancel this order now"],
  ])("says what %s means", async (code, status, title) => {
    post.mockRejectedValue(refused(code, status))
    show(CUSTODY)
    open()
    tick()
    send()
    expect((await screen.findByRole("alert")).textContent).toContain(title)
  })

  it("after success the order is asked again and the dialog closes, without a reload", async () => {
    const { invalidate } = show(CUSTODY)
    open()
    tick()
    send()

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: orderQueryKeys.detail("o1"),
    })
    // The room's next reading: the order is being closed, so no cancel any more.
    setOrder({ ...CUSTODY, isSettling: true, actions: [] })
    expect(screen.queryByRole("button", { name: "Cancel order" })).toBeNull()
  })
})
