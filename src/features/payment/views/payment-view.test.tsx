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

import { orderDetailResponse } from "@/features/orders/testing/orders"
import { fakeCavos, fakeWallet } from "@/hooks/testing/wallet"
import { useWallet } from "@/hooks/use-wallet"
import { http, HttpError } from "@/lib/http"
import { orderQueryKeys } from "@/lib/query-keys"

import {
  builtTransaction,
  paymentDetails,
  transactionStatus,
} from "../testing/payment"
import { PaymentView } from "./payment-view"

vi.mock("@/hooks/use-wallet", () => ({ useWallet: vi.fn() }))

const get = vi.spyOn(http, "get")
const post = vi.spyOn(http, "post")
const signXdr = vi.fn<(xdr: string) => Promise<string>>(async () => "SIGNED")
const DETAILS = "/api/orders/o1/payment-details"
const NOTICE = "/api/orders/o1/payment-notice"
const RELEASE = "/api/orders/o1/release"
const SUBMIT = "/api/orders/o1/escrow-transactions/tx-1/submit"
const CONFIRM = "/api/orders/o1/escrow-transactions/tx-1/confirm"

const refused = (code: string, status = 409) =>
  new HttpError("planted server text", {
    kind: status === 503 ? "server" : status === 403 ? "forbidden" : "conflict",
    status,
    code,
  })
const lost = () => new HttpError("x", { kind: "network", status: null })

let client: QueryClient

beforeEach(() => {
  vi.resetAllMocks()
  signXdr.mockResolvedValue("SIGNED")
  vi.mocked(useWallet).mockReturnValue(
    fakeCavos({ wallet: fakeWallet({ signXdr }) }) as unknown as ReturnType<
      typeof useWallet
    >
  )
  get.mockImplementation(async (path) => {
    if (path === DETAILS) return paymentDetails()
    throw new Error(`Unexpected read: ${path}`)
  })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

/** The room's copy of the order, as `useOrder` keeps it. */
function setOrder(overrides: Record<string, unknown>) {
  act(() => {
    client.setQueryData(orderQueryKeys.detail("o1"), {
      ...orderDetailResponse(overrides),
      clockOffset: 0,
    })
  })
}

function show(overrides: Record<string, unknown>) {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const invalidate = vi.spyOn(client, "invalidateQueries")
  setOrder(overrides)
  render(
    <QueryClientProvider client={client}>
      <PaymentView
        orderId="o1"
        receipts={<p>receipts slot</p>}
        warning={<p>warning slot</p>}
      />
    </QueryClientProvider>
  )
  return { invalidate }
}

const text = () => document.body.textContent ?? ""
const button = (name: string) => screen.getByRole("button", { name })
const detailReads = () => get.mock.calls.filter(([path]) => path === DETAILS)

const PAYING = {
  state: "IN_CUSTODY",
  role: "buyer",
  actions: ["PAYMENT_NOTICE", "BUYER_CANCELLATION"],
}
const CONFIRMING = {
  state: "PAYMENT_MARKED",
  role: "seller",
  actions: ["SELLER_CONFIRMATION"],
}

describe("payment details", () => {
  it.each([
    ["IN_CUSTODY", "buyer", true],
    ["PAYMENT_MARKED", "buyer", true],
    ["IN_DISPUTE", "buyer", true],
    ["IN_CUSTODY", "seller", true],
    ["PAYMENT_MARKED", "seller", true],
    ["IN_DISPUTE", "seller", true],
    ["CREATED", "buyer", false],
    ["CREATED", "seller", false],
    ["IN_DISPUTE", "arbiter", false],
    ["CANCELLED", "buyer", false],
    ["CANCELLED", "seller", false],
  ])(
    "FR-001, FR-002: in %s the %s asks for them: %s",
    async (state, role, asks) => {
      show({ state, role, actions: [] })
      if (asks) {
        await screen.findByText("Reference")
      } else {
        await act(async () => {})
        expect(text()).toBe("")
      }
      expect(detailReads()).toHaveLength(asks ? 1 : 0)
    }
  )

  it("never puts them in storage or in the address", async () => {
    const setItem = vi.spyOn(Storage.prototype, "setItem")
    show(PAYING)
    await screen.findByText("DE89370400440532013000")
    expect(setItem).not.toHaveBeenCalled()
    expect(window.location.href).not.toContain("DE89")
  })

  it("says when they cannot be read, and reads again on retry", async () => {
    get.mockRejectedValueOnce(refused("X", 503))
    show(PAYING)
    await screen.findByText("We could not read the payment details")
    fireEvent.click(screen.getByRole("button", { name: /Try again/ }))
    await screen.findByText("Pay by SEPA transfer")
  })
})

describe("I have paid (#69)", () => {
  it("FR-008: the receipt comes first and is optional; the notice moves no money", async () => {
    show(PAYING)
    await screen.findByText("Pay by SEPA transfer")
    const steps = [...document.querySelectorAll("ol > li h3")].map(
      ({ textContent }) => textContent
    )
    expect(steps[0]).toContain("Add a receipt (optional)")
    expect(steps[1]).toContain("Say that you paid")
    expect(text()).toContain("receipts slot")
    expect(text()).toContain("Adding it alone changes nothing")
    expect(text()).toContain(
      "It moves no money: the USDC stays in escrow until the seller releases it."
    )
    expect(post).not.toHaveBeenCalled()
  })

  it("FR-029: shows every phase, and the state changes only with the server's answer", async () => {
    vi.useFakeTimers()
    let finishSigning: (xdr: string) => void = () => {}
    signXdr.mockImplementation(
      () => new Promise((resolve) => (finishSigning = resolve))
    )
    post.mockImplementation(async (path) => {
      if (path === NOTICE) return builtTransaction()
      if (path === SUBMIT) return transactionStatus()
      if (path === CONFIRM) return transactionStatus()
      throw new Error(path)
    })
    const { invalidate } = show(PAYING)
    await act(() => vi.advanceTimersByTimeAsync(0))

    act(() => fireEvent.click(button("I have paid")))
    expect(text()).toContain("Preparing the transaction…")
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(text()).toContain("Sign it in your wallet")
    expect(signXdr).toHaveBeenCalledWith("UNSIGNED")

    await act(async () => finishSigning("SIGNED"))
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(post).toHaveBeenCalledWith(SUBMIT, { signedXdr: "SIGNED" })
    expect(text()).toContain("Confirming on the network…")
    // On its way: only followed, with no button to sign again.
    expect(screen.queryByRole("button", { name: "I have paid" })).toBeNull()

    // Landed, but the order is not moved yet: the page says so and moves nothing itself.
    post.mockImplementation(async (path) =>
      path === CONFIRM ? transactionStatus({ status: "CONFIRMED" }) : null
    )
    await act(() => vi.advanceTimersByTimeAsync(3_100))
    expect(text()).toContain("Confirmed. Updating the order…")
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: orderQueryKeys.detail("o1"),
    })
    expect(text()).toContain("Say that you paid")

    // Only the room's reading of the order moves it.
    setOrder({ ...PAYING, state: "PAYMENT_MARKED", actions: [] })
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(text()).not.toContain("Say that you paid")
    expect(text()).toContain("Pay by SEPA transfer")
  })

  it.each([
    ["DEADLINE_PASSED", 409, "The time to pay is over"],
    ["ORDER_ON_HOLD", 409, "This order is on hold"],
    ["ORDER_STATE_NOT_ALLOWED", 409, "The order moved on meanwhile"],
    ["ESCROW_UNAVAILABLE", 503, "Trustless Work could not prepare it"],
    ["ACTOR_NOT_ALLOWED", 403, "Only the buyer can say they paid"],
  ])(
    "a build refused with %s says so, and nothing is signed",
    async (code, status, title) => {
      post.mockRejectedValue(refused(code, status))
      show(PAYING)
      await screen.findByText("Pay by SEPA transfer")
      fireEvent.click(button("I have paid"))
      expect((await screen.findByRole("alert")).textContent).toContain(title)
      expect(text()).toContain("Nothing")
      expect(text()).not.toContain("planted server text")
      expect(signXdr).not.toHaveBeenCalled()
    }
  )

  it("a submit refused after the deadline says that nothing was sent", async () => {
    post.mockImplementation(async (path) => {
      if (path === NOTICE) return builtTransaction()
      throw refused("DEADLINE_PASSED")
    })
    show(PAYING)
    await screen.findByText("Pay by SEPA transfer")
    fireEvent.click(button("I have paid"))
    const alert = await screen.findByRole("alert")
    expect(alert.textContent).toContain("The time to pay is over")
    expect(alert.textContent).toContain("Nothing was sent")
  })

  it("asks to connect a wallet, and declines are not errors of the server", async () => {
    post.mockResolvedValue(builtTransaction())
    vi.mocked(useWallet).mockReturnValue(
      fakeCavos({ wallet: null }) as unknown as ReturnType<typeof useWallet>
    )
    show(PAYING)
    await screen.findByText("Pay by SEPA transfer")
    fireEvent.click(button("I have paid"))
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Connect your wallet to sign"
    )
    cleanup()

    vi.mocked(useWallet).mockReturnValue(
      fakeCavos({ wallet: fakeWallet({ signXdr }) }) as unknown as ReturnType<
        typeof useWallet
      >
    )
    signXdr.mockRejectedValue(new Error("User rejected the request"))
    show(PAYING)
    await screen.findByText("Pay by SEPA transfer")
    fireEvent.click(button("I have paid"))
    expect((await screen.findByRole("alert")).textContent).toContain(
      "You declined in your wallet"
    )
    expect(post).not.toHaveBeenCalledWith(SUBMIT, expect.anything())
  })

  it("never calls a lost send a failure: it reads the server, and offers no new signature", async () => {
    post.mockImplementation(async (path) => {
      if (path === NOTICE) return builtTransaction()
      if (path === SUBMIT) throw lost()
      if (path === CONFIRM) throw lost()
      throw new Error(path)
    })
    show(PAYING)
    await screen.findByText("Pay by SEPA transfer")
    fireEvent.click(button("I have paid"))
    await screen.findByText("We could not confirm it was sent")
    expect(text()).toContain("it may have been sent")
    expect(screen.queryByRole("alert")).toBeNull()
    expect((button("I have paid") as HTMLButtonElement).disabled).toBe(true)

    // The server answers: it was sent, so the page follows it.
    post.mockImplementation(async (path) =>
      path === CONFIRM ? transactionStatus() : null
    )
    fireEvent.click(button("Check again"))
    await screen.findByText("Confirming on the network…")
    expect(signXdr).toHaveBeenCalledOnce()
  })

  it("a lost send that never reached the server is sent again with the same signature", async () => {
    let sends = 0
    post.mockImplementation(async (path) => {
      if (path === NOTICE) return builtTransaction()
      if (path === SUBMIT) {
        sends += 1
        if (sends === 1) throw lost()
        return transactionStatus()
      }
      if (path === CONFIRM) {
        return transactionStatus({
          status: sends === 1 ? "BUILT" : "SUBMITTED",
        })
      }
      throw new Error(path)
    })
    show(PAYING)
    await screen.findByText("Pay by SEPA transfer")
    fireEvent.click(button("I have paid"))
    await screen.findByText("Your signature did not reach the server")
    fireEvent.click(button("Send it again"))
    await screen.findByText("Confirming on the network…")
    expect(signXdr).toHaveBeenCalledOnce()
    expect(sends).toBe(2)
  })

  it("an expired notice says that nothing moved, and can be signed again", async () => {
    post.mockImplementation(async (path) => {
      if (path === NOTICE) return builtTransaction()
      if (path === SUBMIT) return transactionStatus()
      return transactionStatus({ status: "EXPIRED" })
    })
    show(PAYING)
    await screen.findByText("Pay by SEPA transfer")
    fireEvent.click(button("I have paid"))
    await screen.findByText("Your signature expired")
    expect(text()).toContain("Nothing moved")
    expect((button("I have paid") as HTMLButtonElement).disabled).toBe(false)
  })

  it.each([
    ["the server does not allow it", { actions: [] }],
    ["the order is held", { isHeld: true, actions: [] }],
    ["the order is being cancelled", { isSettling: true, actions: [] }],
    [
      "the time is up",
      { deadlineAt: new Date(Date.now() - 1_000).toISOString() },
    ],
  ])("offers no notice when %s", async (_, overrides) => {
    show({ ...PAYING, ...overrides })
    await screen.findByText("Reference")
    expect(screen.queryByRole("button", { name: "I have paid" })).toBeNull()
  })
})

describe("last minutes to pay (F-06)", () => {
  it("FR-042: the warning sits right above I have paid", async () => {
    show(PAYING)
    const paid = await screen.findByRole("button", { name: "I have paid" })
    expect(paid.previousElementSibling?.textContent).toBe("warning slot")
  })

  it.each([
    ["the order is held", { isHeld: true, actions: [] }],
    ["the order is being cancelled", { isSettling: true, actions: [] }],
    [
      "the notice is on its way",
      { inFlight: { id: "tx-1", action: "MARK_PAID" } },
    ],
  ])("FR-042: no warning when %s", async (_, overrides) => {
    post.mockImplementation(async (path) =>
      path === CONFIRM ? transactionStatus() : null
    )
    show({ ...PAYING, ...overrides })
    await screen.findByText("Reference")
    expect(text()).not.toContain("warning slot")
  })

  it("FR-035: while funds return the seller is not told to wait for the payment", async () => {
    show({ state: "IN_CUSTODY", role: "seller", isSettling: true, actions: [] })
    await screen.findByText("DE89370400440532013000")
    expect(text()).not.toContain("The buyer pays you outside this app")
    cleanup()
    show({ state: "IN_CUSTODY", role: "seller", actions: [] })
    await screen.findByText("DE89370400440532013000")
    expect(text()).toContain("The buyer pays you outside this app")
  })

  it.each([
    ["funds return", { isSettling: true, actions: [] }],
    [
      "the time to pay is over",
      { deadlineAt: new Date(Date.now() - 1_000).toISOString() },
    ],
  ])(
    "FR-035, OD-B21: when %s the buyer reads the seller's details, not to pay",
    async (_, overrides) => {
      show({ ...PAYING, ...overrides })
      await screen.findByText("The seller's SEPA transfer details")
      expect(text()).toContain("Do not pay now: the order is being closed.")
      expect(text()).not.toContain("Pay by SEPA transfer")
      expect(text()).not.toContain("Write the reference")
      // Still readable.
      expect(text()).toContain("DE89370400440532013000")
    }
  )

  it.each([
    ["the buyer", PAYING],
    ["the seller", { state: "IN_CUSTODY", role: "seller", actions: [] }],
  ])("a held order keeps the usual text for %s", async (_, order) => {
    show({ ...order, isHeld: true, actions: [] })
    await screen.findByText("Reference")
    expect(text()).not.toContain("Do not pay now")
  })

  it("FR-035: while funds return the buyer sees no time left to pay", async () => {
    show({ ...PAYING, isSettling: true, actions: [] })
    await screen.findByText("Reference")
    expect(text()).not.toContain("Time left to pay")
    expect(screen.queryByRole("timer")).toBeNull()
    cleanup()
    show(PAYING)
    await screen.findByText("Pay by SEPA transfer")
    expect(text()).toContain("Time left to pay")
  })
})

describe("the result of a cancelled order (F-06)", () => {
  const RETURNED = {
    state: "CANCELLED",
    deadlineAt: null,
    actions: [],
    history: [
      {
        sequence: 0,
        toState: "CREATED",
        actorRole: "BUYER",
        reason: "OFFER_ACCEPTED",
        createdAt: "2026-12-23T10:00:00.000Z",
        txHash: null,
      },
      {
        sequence: 1,
        toState: "CANCELLED",
        actorRole: "BUYER",
        reason: "BUYER_CANCELLATION",
        createdAt: "2026-12-23T10:10:00.000Z",
        txHash: "cd".repeat(32),
      },
    ],
  }

  it.each(["buyer", "seller"])(
    "FR-036: the %s sees what returned to the seller, from the rows, with the hashes to copy",
    async (role) => {
      get.mockResolvedValue(
        orderDetailResponse({
          ...RETURNED,
          role,
          result: {
            gross: "50",
            protocolFee: "0.15",
            platformFee: "0.5",
            net: "49.35",
            excessReturned: "0",
            // What the server lists: every confirmed transaction of the order, then the return.
            transactions: [
              { action: "DEPLOY", txHash: "01".repeat(32) },
              { action: "FUND", txHash: "02".repeat(32) },
              { action: "DISPUTE", txHash: "ab".repeat(32) },
              { action: "RESOLVE_DISPUTE", txHash: "cd".repeat(32) },
            ],
          },
        })
      )
      show({ ...RETURNED, role })
      await screen.findByText("Returned from escrow")
      for (const part of [
        "Returned from escrow50.00 USDC",
        "Trustless Work fee, 0.3 %0.15 USDC",
        "Platform fee, 1 %0.50 USDC",
        "The seller received49.35 USDC",
        `The escrow created${"01".repeat(32)}`,
        `The deposit${"02".repeat(32)}`,
        `The dispute${"ab".repeat(32)}`,
        `The return${"cd".repeat(32)}`,
      ]) {
        expect(text()).toContain(part)
      }
      expect(screen.getByRole("button", { name: /The return/ })).toBeTruthy()
      expect(text()).not.toContain("The buyer received")
    }
  )

  it("waits for the rows of a return, asking again like a completed order", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    get.mockResolvedValue(orderDetailResponse({ ...RETURNED, result: null }))
    show(RETURNED)
    await screen.findByText("The amounts are being recorded")
    const reads = get.mock.calls.length
    await act(() => vi.advanceTimersByTimeAsync(10_100))
    expect(get.mock.calls.length).toBeGreaterThan(reads)
  })

  it("an order that never had a return shows no result and never asks for one", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const [created, cancelled] = RETURNED.history
    // The server still answers a result with no amounts for it.
    get.mockResolvedValue(
      orderDetailResponse({
        ...RETURNED,
        result: {
          gross: null,
          protocolFee: null,
          platformFee: null,
          net: null,
          excessReturned: "0",
          transactions: [{ action: "DEPLOY", txHash: "01".repeat(32) }],
        },
      })
    )
    show({ ...RETURNED, history: [created, { ...cancelled, txHash: null }] })
    await act(() => vi.advanceTimersByTimeAsync(30_000))
    expect(text()).toBe("")
    expect(get).not.toHaveBeenCalled()
  })
})

describe("Confirm and release (#70)", () => {
  it("FR-012: before the button, says it cannot be undone and to check the account, not the receipt", async () => {
    show(CONFIRMING)
    await screen.findByText("The buyer pays into your SEPA transfer account")
    const warning = screen.getByText("A release cannot be undone")
    const release = button("Confirm and release")
    expect(
      warning.compareDocumentPosition(release) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(text()).toContain("Check your own bank account, not the receipt")
    expect(text()).toContain("Reference7A1B-C2D3")
    expect(text()).toContain("Receipts from the buyerreceipts slot")
  })

  it("FR-029: shows the phases, and completes only with the server's answer", async () => {
    vi.useFakeTimers()
    post.mockImplementation(async (path) => {
      if (path === RELEASE)
        return builtTransaction({ action: "APPROVE_AND_RELEASE" })
      if (path === SUBMIT || path === CONFIRM) {
        return transactionStatus({
          action: "APPROVE_AND_RELEASE",
          orderState: "PAYMENT_MARKED",
        })
      }
      throw new Error(path)
    })
    show(CONFIRMING)
    await act(() => vi.advanceTimersByTimeAsync(0))
    act(() => fireEvent.click(button("Confirm and release")))
    expect(text()).toContain("Preparing the transaction…")
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(text()).toContain("Confirming on the network…")
    expect(text()).toContain("A release cannot be undone")
  })

  it("keeps checking when Trustless Work answers ESCROW_ALREADY_RELEASED", async () => {
    post.mockImplementation(async (path) => {
      if (path === RELEASE)
        return builtTransaction({ action: "APPROVE_AND_RELEASE" })
      return transactionStatus({
        action: "APPROVE_AND_RELEASE",
        errorCode: "ESCROW_ALREADY_RELEASED",
        orderState: "PAYMENT_MARKED",
      })
    })
    show(CONFIRMING)
    await screen.findByText("A release cannot be undone")
    fireEvent.click(button("Confirm and release"))
    await screen.findByText("The escrow already reads as released")
    expect(text()).toContain("The page keeps checking the network")
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it.each([
    ["DEADLINE_PASSED", 409, "The time to confirm is over"],
    ["ORDER_ON_HOLD", 409, "This order is on hold"],
    ["ORDER_STATE_NOT_ALLOWED", 409, "The order moved on meanwhile"],
    ["ESCROW_UNAVAILABLE", 503, "Trustless Work could not prepare it"],
    ["ACTOR_NOT_ALLOWED", 403, "Only the seller can release"],
  ])("a release refused with %s says so", async (code, status, title) => {
    post.mockRejectedValue(refused(code, status))
    show(CONFIRMING)
    await screen.findByText("A release cannot be undone")
    fireEvent.click(button("Confirm and release"))
    expect((await screen.findByRole("alert")).textContent).toContain(title)
    expect(signXdr).not.toHaveBeenCalled()
  })

  it("a held order shows the account and offers no release", async () => {
    show({ ...CONFIRMING, isHeld: true, actions: [] })
    await screen.findByText("The buyer pays into your SEPA transfer account")
    expect(screen.queryByText("A release cannot be undone")).toBeNull()
    expect(
      screen.queryByRole("button", { name: "Confirm and release" })
    ).toBeNull()
  })

  it("reads the order again from the server when asked to show where it stands", async () => {
    post.mockRejectedValue(refused("ORDER_STATE_NOT_ALLOWED"))
    const { invalidate } = show(CONFIRMING)
    await screen.findByText("A release cannot be undone")
    fireEvent.click(button("Confirm and release"))
    await screen.findByRole("alert")
    invalidate.mockClear()
    fireEvent.click(button("Show where it stands"))
    await waitFor(() =>
      expect(invalidate).toHaveBeenCalledWith({
        queryKey: orderQueryKeys.detail("o1"),
      })
    )
  })
})

describe("a signature already on its way (reload, another tab)", () => {
  const ON_ITS_WAY = (action: string) => ({ id: "tx-1", action })

  it.each([
    [PAYING, "MARK_PAID", "I have paid", "PAYMENT_MARKED"],
    [CONFIRMING, "APPROVE_AND_RELEASE", "Confirm and release", "COMPLETED"],
  ] as const)(
    "follows it with its phase and no button, then shows what the server answers (%#)",
    async (order, action, label, next) => {
      vi.useFakeTimers()
      post.mockImplementation(async (path) =>
        path === CONFIRM ? transactionStatus({ action }) : null
      )
      const { invalidate } = show({
        ...order,
        inFlight: ON_ITS_WAY(action),
      })
      await act(() => vi.advanceTimersByTimeAsync(0))
      expect(text()).toContain("Confirming on the network…")
      expect(screen.queryByRole("button", { name: label })).toBeNull()
      expect(post).toHaveBeenCalledWith(CONFIRM, undefined, expect.anything())
      expect(signXdr).not.toHaveBeenCalled()

      post.mockImplementation(async (path) =>
        path === CONFIRM
          ? transactionStatus({ action, status: "CONFIRMED" })
          : null
      )
      await act(() => vi.advanceTimersByTimeAsync(3_100))
      expect(text()).toContain("Confirmed. Updating the order…")
      expect(invalidate).toHaveBeenCalledWith({
        queryKey: orderQueryKeys.detail("o1"),
      })
      expect(screen.queryByRole("button", { name: label })).toBeNull()

      setOrder({ ...order, state: next, actions: [], inFlight: null })
      await act(() => vi.advanceTimersByTimeAsync(0))
      expect(text()).not.toContain("Confirmed. Updating the order…")
    }
  )

  it.each(["FAILED", "EXPIRED"] as const)(
    "once it is %s the button is back",
    async (status) => {
      post.mockImplementation(async (path) =>
        path === CONFIRM
          ? transactionStatus({ action: "APPROVE_AND_RELEASE", status })
          : null
      )
      show({ ...CONFIRMING, inFlight: ON_ITS_WAY("APPROVE_AND_RELEASE") })
      expect(
        await screen.findByRole("button", { name: "Confirm and release" })
      ).toBeTruthy()
      expect(text()).not.toContain("Confirming on the network…")
    }
  )

  it("a second tab picks it up when the room's reading reports it", async () => {
    post.mockImplementation(async (path) =>
      path === CONFIRM ? transactionStatus() : null
    )
    show(PAYING)
    await screen.findByRole("button", { name: "I have paid" })
    setOrder({ ...PAYING, inFlight: ON_ITS_WAY("MARK_PAID") })
    await screen.findByText("Confirming on the network…")
    expect(screen.queryByRole("button", { name: "I have paid" })).toBeNull()
  })

  it("is followed on a held order too, still with no button", async () => {
    post.mockImplementation(async (path) =>
      path === CONFIRM
        ? transactionStatus({ action: "APPROVE_AND_RELEASE" })
        : null
    )
    show({
      ...CONFIRMING,
      isHeld: true,
      actions: [],
      inFlight: ON_ITS_WAY("APPROVE_AND_RELEASE"),
    })
    await screen.findByText("Confirming on the network…")
    expect(screen.queryByRole("button")).toBeNull()
  })
})
