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

import { fakeCavos, fakeWallet } from "@/hooks/testing/wallet"
import { useWallet } from "@/hooks/use-wallet"
import { http, HttpError } from "@/lib/http"
import { orderQueryKeys } from "@/lib/query-keys"

import { escrowKeys } from "../hooks/use-escrow-panel"
import type { DepositStatus } from "../schemas/deposit.schema"
import {
  built,
  CONTRACT,
  depositOrder,
  depositStatus,
  HASH,
  transaction,
} from "../testing/deposit"
import { DepositView } from "./deposit-view"

vi.mock("@/hooks/use-wallet", () => ({ useWallet: vi.fn() }))

const get = vi.spyOn(http, "get")
const post = vi.spyOn(http, "post")
const signXdr = vi.fn(async () => "SIGNED")

const conflict = (code: string, status = 409) =>
  new HttpError("planted server text", {
    kind:
      status === 503 ? "server" : status === 429 ? "rate_limited" : "conflict",
    status,
    code,
  })
const lost = () => new HttpError("x", { kind: "network", status: null })

let order = depositOrder()
let statuses: (DepositStatus | Error)[] = []

/** Each GET of the deposit takes the next answer; the last one repeats. */
function serve(...answers: (DepositStatus | Error)[]) {
  statuses = answers
}

beforeEach(() => {
  vi.resetAllMocks()
  order = depositOrder()
  signXdr.mockResolvedValue("SIGNED")
  vi.mocked(useWallet).mockReturnValue(
    fakeCavos({ wallet: fakeWallet({ signXdr }) }) as unknown as ReturnType<
      typeof useWallet
    >
  )
  get.mockImplementation(async (path) => {
    if (path === "/api/orders/o1") return order
    const next = statuses.length > 1 ? statuses.shift()! : statuses[0]!
    if (next instanceof Error) throw next
    return next
  })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

function show() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const invalidate = vi.spyOn(client, "invalidateQueries")
  render(
    <QueryClientProvider client={client}>
      <DepositView orderId="o1" />
    </QueryClientProvider>
  )
  return { invalidate }
}

const text = () => document.body.textContent ?? ""
const button = (name: string | RegExp) => screen.getByRole("button", { name })
const currentStep = () =>
  document.querySelector('[aria-current="step"] h3')?.textContent ?? ""
const deposit = () =>
  post.mock.calls.filter(([path]) => path.endsWith("/deposit"))
const submits = () =>
  post.mock.calls.filter(([path]) => path.endsWith("/submit"))

async function ready(name: string | RegExp = "Create the escrow") {
  return screen.findByRole("button", { name })
}

describe("seller: a reload shows the server's step (T037, FR-031)", () => {
  it.each([
    [
      "nothing yet",
      depositStatus(),
      "1Create the escrow, Your turn",
      "Create the escrow",
    ],
    [
      "a prepared transaction not signed (reload while approving)",
      depositStatus({ transaction: transaction() }),
      "1Create the escrow, Your turn",
      "Create the escrow",
    ],
    [
      "the escrow created",
      depositStatus({
        step: "FUND",
        contractId: CONTRACT,
        transaction: transaction({ status: "CONFIRMED" }),
      }),
      "2Deposit, Your turn",
      "Deposit 50.00 USDC",
    ],
  ])("%s", async (_, status, step, action) => {
    serve(status)
    show()

    expect(await ready(action)).toHaveProperty("disabled", false)
    expect(currentStep()).toBe(step)
  })

  it.each([
    [
      "the deploy on its way",
      depositStatus({
        step: "WAIT",
        transaction: transaction({ status: "SUBMITTED" }),
      }),
      "1Create the escrow, In progress",
      "Confirming on the network…",
    ],
    [
      "the deploy landed, the escrow not recorded yet",
      depositStatus({
        step: "WAIT",
        transaction: transaction({ status: "CONFIRMED" }),
      }),
      "1Create the escrow, In progress",
      "Recording the escrow…",
    ],
    [
      "the deposit on its way",
      depositStatus({
        step: "WAIT",
        contractId: CONTRACT,
        transaction: transaction({ action: "FUND", status: "SUBMITTED" }),
      }),
      "2Deposit, In progress",
      "Confirming on the network…",
    ],
    [
      "the deposit landed and still checked",
      depositStatus({
        step: "VERIFY",
        contractId: CONTRACT,
        transaction: transaction({ action: "FUND", status: "CONFIRMED" }),
        check: { result: "pending", reason: "NOT_INDEXED" },
      }),
      "3Verify, In progress",
      "Checking the deposit…",
    ],
  ])("%s: in progress, no approval offered", async (_, status, step, phase) => {
    serve(status)
    post.mockResolvedValue(status.transaction)
    show()

    expect(await screen.findByText(phase)).toBeTruthy()
    expect(currentStep()).toBe(step)
    expect(
      screen.queryByRole("button", { name: /Create the escrow|Deposit/ })
    ).toBeNull()
  })

  it("shows the proof of each step the server confirmed, and only those", async () => {
    serve(
      depositStatus({
        step: "VERIFY",
        contractId: CONTRACT,
        transaction: transaction({ action: "FUND", status: "CONFIRMED" }),
        check: { result: "pending", reason: "BALANCE_SHORT" },
      })
    )
    show()

    const escrow = await screen.findByRole("link", { name: /View the escrow/ })
    expect(escrow.getAttribute("href")).toContain(CONTRACT)
    expect(
      screen
        .getByRole("link", { name: /View the deposit/ })
        .getAttribute("href")
    ).toContain(HASH)
    expect(text()).toContain("3Verify, In progress")
  })

  it("all done once the server moved the order", async () => {
    serve(
      depositStatus({
        step: null,
        contractId: CONTRACT,
        transaction: transaction({
          action: "FUND",
          status: "CONFIRMED",
          orderState: "IN_CUSTODY",
        }),
        check: { result: "pass", reason: null },
      })
    )
    show()

    await screen.findByText(/View the deposit/)
    expect(text()).toContain("3Verify, Done")
    expect(document.querySelector('[aria-current="step"]')).toBeNull()
  })

  it("says when deposits are closed", async () => {
    serve(depositStatus({ step: null, readiness: null }))
    show()

    expect(
      await screen.findByText("Deposits are closed for this order")
    ).toBeTruthy()
  })
})

describe("seller: nothing shows as done before the server says so (T037)", () => {
  it("after the send, the step stays until the server's next answer", async () => {
    serve(depositStatus())
    post.mockImplementation(async (path) =>
      path.endsWith("/deposit") ? built() : transaction({ status: "SUBMITTED" })
    )
    show()
    fireEvent.click(await ready())

    await waitFor(() => expect(submits()).toHaveLength(1))
    expect(submits()[0]![1]).toEqual({ signedXdr: "SIGNED" })
    expect(signXdr).toHaveBeenCalledWith("UNSIGNED")
    expect(text()).not.toContain("Create the escrow, Done")
    expect(screen.queryByRole("link", { name: /View the escrow/ })).toBeNull()
  })

  it("shows each phase of the approval while it is in flight", async () => {
    serve(depositStatus())
    let sign: (xdr: string) => void = () => {}
    signXdr.mockImplementation(() => new Promise((resolve) => (sign = resolve)))
    post.mockImplementation(async (path) =>
      path.endsWith("/deposit") ? built() : transaction({ status: "SUBMITTED" })
    )
    show()
    fireEvent.click(await ready())

    expect(await screen.findByText("Approve it in your wallet")).toBeTruthy()
    expect(button("Create the escrow")).toHaveProperty("disabled", true)
    await act(async () => sign("SIGNED"))
    await waitFor(() => expect(submits()).toHaveLength(1))
  })
})

describe("seller: messages and the way to fix each (T036, FR-030)", () => {
  it("explains the two approvals before the first one", async () => {
    serve(depositStatus())
    show()
    await ready()

    expect(text()).toContain(
      "You approve two transactions in your wallet: the first creates this order's escrow, the second moves 50.00 USDC into it."
    )
  })

  it("OD-B17: says an extra transfer comes back minus its fees, with the order's own percentages", async () => {
    order = depositOrder({
      protocolFeePercent: "0.7",
      platformFeePercent: "2.5",
    })
    serve(depositStatus())
    show()
    await ready()

    expect(text()).toContain("Deposit only through this page")
    expect(text()).toContain(
      "minus the 0.7 % Trustless Work fee and the 2.5 % platform fee on that extra amount"
    )
  })

  it.each([
    ["NO_XLM", "Your wallet needs XLM", "Open wallet setup"],
    ["NO_TRUSTLINE", "Your wallet cannot hold USDC yet", "Open wallet setup"],
    ["NO_USDC", "Not enough USDC", "Open the faucet"],
  ] as const)(
    "%s: says what is missing and where to fix it",
    async (problem, title, fix) => {
      serve(
        depositStatus({
          readiness: {
            xlm: "1",
            hasTrustline: false,
            assetBalance: "12.5",
            problems: [problem],
          },
        })
      )
      show()

      expect(await screen.findByText(title)).toBeTruthy()
      expect(screen.getByRole("link", { name: new RegExp(fix) })).toBeTruthy()
      expect(button("Create the escrow")).toHaveProperty("disabled", true)
      if (problem === "NO_USDC") {
        expect(text()).toContain(
          "needs 50.0000000 USDC and your wallet has 12.5"
        )
      }
      if (fix === "Open wallet setup") {
        expect(
          screen.getByRole("link", { name: fix }).getAttribute("href")
        ).toBe("/onboarding?next=%2Forders%2Fo1")
      }
    }
  )

  it.each([
    [
      "rejected in the wallet",
      new Error("kit/vault: the user rejected this transaction"),
      "You declined in your wallet",
    ],
    [
      "another wallet failure",
      new Error("boom"),
      "Your wallet did not approve it",
    ],
  ])("%s: nothing was sent", async (_, failure, title) => {
    serve(depositStatus())
    post.mockResolvedValue(built())
    signXdr.mockRejectedValue(failure)
    show()
    fireEvent.click(await ready())

    expect(await screen.findByText(title)).toBeTruthy()
    expect(text()).toContain("Nothing was sent")
    expect(submits()).toHaveLength(0)
    expect(button("Create the escrow")).toHaveProperty("disabled", false)
  })

  it("asks to connect the wallet when this browser has none", async () => {
    vi.mocked(useWallet).mockReturnValue(
      fakeCavos() as unknown as ReturnType<typeof useWallet>
    )
    serve(depositStatus())
    post.mockResolvedValue(built())
    show()
    fireEvent.click(await ready())

    expect(
      await screen.findByText("Connect your wallet to approve")
    ).toBeTruthy()
    expect(submits()).toHaveLength(0)
  })

  it.each([
    [
      "BUYER_TRUSTLINE_MISSING",
      409,
      "The buyer's wallet cannot receive it yet",
    ],
    ["ESCROW_UNAVAILABLE", 503, "Deposits are not available right now"],
    ["STELLAR_UNAVAILABLE", 503, "The Stellar network did not answer"],
    ["ESCROW_ROLES_INVALID", 409, "This escrow cannot be created"],
    ["ESCROW_CONFIG_REJECTED", 502, "Trustless Work refused this escrow"],
    ["DEADLINE_PASSED", 409, "The time to deposit is over"],
  ])(
    "preparing refused with %s: plain words, nothing signed",
    async (code, status, title) => {
      serve(depositStatus())
      post.mockRejectedValue(conflict(code, status))
      show()
      fireEvent.click(await ready())

      expect(await screen.findByText(title)).toBeTruthy()
      expect(text()).not.toContain("planted")
      expect(signXdr).not.toHaveBeenCalled()
    }
  )

  it("the approval came too late: says so, and a new one starts over", async () => {
    serve(depositStatus())
    post.mockImplementation(async (path) => {
      if (path.endsWith("/deposit")) return built()
      throw conflict("TRANSACTION_EXPIRED")
    })
    show()
    fireEvent.click(await ready())

    expect(await screen.findByText("The approval took too long")).toBeTruthy()
    expect(button("Create the escrow")).toHaveProperty("disabled", false)
  })

  it.each([
    ["EXPIRED", "Your last approval expired"],
    ["FAILED", "The creation of the escrow failed on the network"],
  ] as const)(
    "a transaction that ended %s: nothing moved, approve again",
    async (status, title) => {
      serve(
        depositStatus({ transaction: transaction({ status, errorCode: null }) })
      )
      show()

      expect(await screen.findByText(title)).toBeTruthy()
      expect(text()).toContain("Nothing moved")
      expect(await ready()).toHaveProperty("disabled", false)
    }
  )

  it("a send Trustless Work refused keeps being confirmed, with its reason", async () => {
    const waiting = transaction({
      status: "SUBMITTED",
      errorCode: "TX_REJECTED",
    })
    serve(depositStatus({ step: "WAIT", transaction: waiting }))
    post.mockResolvedValue(waiting)
    show()

    expect(
      await screen.findByText("Trustless Work reported a problem")
    ).toBeTruthy()
    expect(text()).toContain("you can approve a new one once it expires")
  })

  it.each([
    ["pending", "SELLER_DEPOSITS_SHORT", "Still confirming"],
    ["failed", "CONFIG_MISMATCH", "The deposit did not pass the checks"],
  ] as const)(
    "a %s check says why; a failure never asks for another deposit",
    async (result, reason, title) => {
      serve(
        depositStatus({
          step: "VERIFY",
          contractId: CONTRACT,
          transaction: transaction({ action: "FUND", status: "CONFIRMED" }),
          check: { result, reason },
        })
      )
      show()

      expect(await screen.findByText(title)).toBeTruthy()
      if (result === "failed") {
        expect(text()).toContain("Do not deposit again")
        expect(text()).toContain("3Verify, Stopped")
      }
      expect(screen.queryByRole("button", { name: /Deposit/ })).toBeNull()
    }
  )

  it("escrow not configured: says so instead of the steps", async () => {
    serve(conflict("ESCROW_UNAVAILABLE", 503))
    show()

    expect(
      await screen.findByText("Deposits are not set up on this platform")
    ).toBeTruthy()
    expect(screen.queryByRole("button", { name: /Create/ })).toBeNull()
  })
})

describe("seller: a send whose answer is lost is never signed again blindly", () => {
  it("not received after all: the same signed transaction is sent again", async () => {
    serve(depositStatus())
    let sends = 0
    post.mockImplementation(async (path) => {
      if (path.endsWith("/deposit")) return built()
      sends += 1
      if (sends === 1) throw lost()
      return transaction({ status: "SUBMITTED" })
    })
    show()
    fireEvent.click(await ready())
    serve(depositStatus({ transaction: transaction({ status: "BUILT" }) }))

    fireEvent.click(
      await screen.findByRole("button", { name: "Send it again" })
    )

    await waitFor(() => expect(submits()).toHaveLength(2))
    expect(submits().map(([, body]) => body)).toEqual([
      { signedXdr: "SIGNED" },
      { signedXdr: "SIGNED" },
    ])
    expect(signXdr).toHaveBeenCalledOnce()
    expect(deposit()).toHaveLength(1)
  })

  it("it did arrive: the page follows it, no new approval", async () => {
    serve(depositStatus())
    post.mockImplementation(async (path) => {
      if (path.endsWith("/deposit")) return built()
      if (path.endsWith("/submit")) throw lost()
      return transaction({ status: "SUBMITTED" })
    })
    show()
    fireEvent.click(await ready())
    serve(
      depositStatus({
        step: "WAIT",
        transaction: transaction({ status: "SUBMITTED" }),
      })
    )

    expect(await screen.findByText("Confirming on the network…")).toBeTruthy()
    expect(screen.queryByRole("alert")).toBeNull()
    expect(signXdr).toHaveBeenCalledOnce()
  })

  it("the server cannot be read: only reading again is offered", async () => {
    serve(depositStatus())
    post.mockImplementation(async (path) => {
      if (path.endsWith("/deposit")) return built()
      throw lost()
    })
    show()
    fireEvent.click(await ready())
    serve(lost())

    expect(
      await screen.findByRole("button", { name: "Check again" })
    ).toBeTruthy()
    expect(text()).toContain("We could not confirm it was sent")
    expect(button("Create the escrow")).toHaveProperty("disabled", true)
  })

  it("Trustless Work busy: the same signed transaction is sent again after a wait", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    serve(depositStatus())
    let sends = 0
    post.mockImplementation(async (path) => {
      if (path.endsWith("/deposit")) return built()
      sends += 1
      if (sends === 1) throw conflict("RATE_LIMITED", 429)
      return transaction({ status: "SUBMITTED" })
    })
    show()
    fireEvent.click(await ready())

    await waitFor(() => expect(submits()).toHaveLength(1))
    await act(async () => vi.advanceTimersByTimeAsync(5_000))

    await waitFor(() => expect(submits()).toHaveLength(2))
    expect(signXdr).toHaveBeenCalledOnce()
  })
})

describe("the server step drives the page", () => {
  it("confirms a transaction on its way every 3 s, then reads the deposit again", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    serve(
      depositStatus({
        step: "WAIT",
        transaction: transaction({ status: "SUBMITTED" }),
      }),
      depositStatus({
        step: "FUND",
        contractId: CONTRACT,
        transaction: transaction({ status: "CONFIRMED" }),
      })
    )
    post
      .mockResolvedValueOnce(transaction({ status: "SUBMITTED" }))
      .mockResolvedValue(transaction({ status: "CONFIRMED" }))
    const { invalidate } = show()

    await waitFor(() =>
      expect(post).toHaveBeenCalledWith(
        "/api/orders/o1/escrow-transactions/tx-1/confirm",
        undefined,
        expect.anything()
      )
    )
    await act(async () => vi.advanceTimersByTimeAsync(3_000))

    expect(await ready("Deposit 50.00 USDC")).toBeTruthy()
    // The escrow now exists: the panel and the order are read again.
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: escrowKeys.panel("o1"),
    })
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: orderQueryKeys.detail("o1"),
    })
  })
})

describe("buyer: the deposit is in progress (T038, FR-032)", () => {
  beforeEach(() => {
    order = depositOrder({ role: "buyer" })
  })

  it("sees the steps, no action, no payment details and no fee note", async () => {
    serve(
      depositStatus({
        step: "WAIT",
        readiness: null,
        transaction: transaction({ status: "SUBMITTED" }),
      })
    )
    post.mockResolvedValue(transaction({ status: "SUBMITTED" }))
    show()

    expect(await screen.findByText("Confirming on the network…")).toBeTruthy()
    expect(text()).toContain("The seller is putting 50.00 USDC in escrow")
    expect(text()).toContain("Do not pay yet")
    expect(text()).not.toContain("Deposit only through this page")
    expect(screen.queryAllByRole("button")).toHaveLength(0)
  })

  it("the custody shows without a reload: the order is read again when the server moves it", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    serve(
      depositStatus({
        step: "VERIFY",
        readiness: null,
        contractId: CONTRACT,
        transaction: transaction({ action: "FUND", status: "CONFIRMED" }),
        check: { result: "pending", reason: "NOT_INDEXED" },
      }),
      depositStatus({
        step: null,
        readiness: null,
        contractId: CONTRACT,
        transaction: transaction({
          action: "FUND",
          status: "CONFIRMED",
          orderState: "IN_CUSTODY",
        }),
        check: { result: "pass", reason: null },
      })
    )
    const { invalidate } = show()
    await screen.findByText("Checking the deposit…")

    await act(async () => vi.advanceTimersByTimeAsync(3_000))

    await waitFor(() =>
      expect(invalidate).toHaveBeenCalledWith({
        queryKey: orderQueryKeys.detail("o1"),
      })
    )
    expect(text()).toContain("3Verify, Done")
  })

  it("a failed check tells the buyer not to pay", async () => {
    serve(
      depositStatus({
        step: "VERIFY",
        readiness: null,
        contractId: CONTRACT,
        transaction: transaction({ action: "FUND", status: "CONFIRMED" }),
        check: { result: "failed", reason: "ANOMALIES" },
      })
    )
    show()

    expect(
      await screen.findByText("The deposit did not pass the checks")
    ).toBeTruthy()
    expect(text()).toContain("Do not pay")
  })
})

describe("loading and errors (FR-036)", () => {
  it("mirrors the steps while loading, then offers a retry on an error", async () => {
    serve(new HttpError("x", { kind: "server", status: 500 }))
    show()

    expect(screen.getByRole("status").textContent).toBe("Loading the deposit")
    expect(
      await screen.findByText("We could not read the deposit")
    ).toBeTruthy()
  })
})
