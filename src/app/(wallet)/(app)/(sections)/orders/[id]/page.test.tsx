// @vitest-environment happy-dom
import { cleanup, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { depositStatus } from "@/features/custody/testing/deposit"
import { evidenceList } from "@/features/evidence/testing/evidence"
import { orderDetailResponse } from "@/features/orders/testing/orders"
import { paymentDetails, tradeResult } from "@/features/payment/testing/payment"
import { createWrapper, fakeCavos, fakeWallet } from "@/hooks/testing/wallet"
import { useWallet } from "@/hooks/use-wallet"
import { http, HttpError } from "@/lib/http"

import OrderPage from "./page"

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock("@/hooks/use-wallet", () => ({ useWallet: vi.fn() }))

const get = vi.spyOn(http, "get")

beforeEach(() => {
  vi.mocked(useWallet).mockReturnValue(
    fakeCavos({ wallet: fakeWallet() }) as unknown as ReturnType<
      typeof useWallet
    >
  )
})
afterEach(() => {
  cleanup()
  get.mockReset()
})

const showPage = async () =>
  render(
    await OrderPage({
      params: Promise.resolve({ id: "o1" }),
      searchParams: Promise.resolve({}),
    }),
    { wrapper: createWrapper() }
  )

const CHAT = {
  messages: [],
  hasOlder: false,
  canWrite: true,
  nextPollSeconds: 5,
}

/** Every read of the room, with the order given; `fail` makes one of them fail. */
function serve(
  order: Record<string, unknown>,
  {
    evidence = evidenceList(),
    fail,
  }: { evidence?: ReturnType<typeof evidenceList>; fail?: string } = {}
) {
  get.mockImplementation(async (path) => {
    if (path === fail) {
      throw new HttpError("x", {
        kind: "server",
        status: 503,
        code: "ESCROW_UNAVAILABLE",
      })
    }
    if (path === "/api/orders/o1") return order
    if (path === "/api/orders/o1/escrow") return { exists: false }
    if (path === "/api/orders/o1/evidence") return evidence
    if (path === "/api/orders/o1/deposit") return depositStatus()
    if (path === "/api/orders/o1/payment-details") return paymentDetails()
    if (path.startsWith("/api/orders/o1/messages")) return CHAT
    throw new Error(`Unexpected read: ${path}`)
  })
}

it("FR-035: when Trustless Work fails, only the escrow panel says so", async () => {
  serve(orderDetailResponse({ state: "IN_CUSTODY", actions: [] }), {
    fail: "/api/orders/o1/escrow",
  })
  await showPage()

  const alert = await screen.findByRole("alert")
  expect(alert.textContent).toContain("We could not read the escrow")
  expect(screen.getAllByRole("alert")).toHaveLength(1)
  expect(screen.getByText("What comes next")).toBeTruthy()
  expect(screen.getByText("Conditions")).toBeTruthy()
  expect(screen.getByText("History")).toBeTruthy()
})

it("FR-028: when the evidence list fails, only the Evidence area says so", async () => {
  serve(orderDetailResponse({ state: "IN_CUSTODY", actions: [] }), {
    fail: "/api/orders/o1/evidence",
  })
  await showPage()

  await screen.findByText("We could not read the evidence")
  // The buyer's receipts come from the same list: they say so too, and nothing else does.
  expect(
    screen.getAllByRole("alert").map(({ textContent }) => textContent)
  ).toEqual([
    expect.stringContaining("We could not read the receipts"),
    expect.stringContaining("We could not read the evidence"),
  ])
  expect(screen.getByText("What comes next")).toBeTruthy()
  expect(screen.getByText("Pay by SEPA transfer")).toBeTruthy()
})

/** The primary button of the view (style guide §5.1): the one filled with the accent. */
const primaryButtons = () =>
  [...document.querySelectorAll("button")]
    .filter((button) => button.className.includes("bg-primary "))
    .map((button) => button.textContent)

const disputeEvidence = evidenceList({
  canAdd: [
    {
      context: "DISPUTE",
      kinds: ["FILE", "BANK_REFERENCE", "NOTE"],
      filesLeft: 5,
      textsLeft: { BANK_REFERENCE: 5, NOTE: 5 },
    },
  ],
})
const receiptEvidence = evidenceList({
  canAdd: [
    {
      context: "PAYMENT_RECEIPT",
      kinds: ["FILE", "BANK_REFERENCE"],
      filesLeft: 5,
      textsLeft: { BANK_REFERENCE: 5 },
    },
  ],
})

interface Cell {
  readonly state: string
  readonly role: string
  /** What the server allows this person now (`actionsOf`). */
  readonly actions: readonly string[]
  readonly isHeld?: boolean
  readonly evidence?: ReturnType<typeof evidenceList>
  /** The one primary action, or none. */
  readonly primary: string | null
  /** What only this cell shows. */
  readonly shows: string
  /** Actions of F-07, still marked as not built. */
  readonly pending: readonly string[]
  /** F-06: *Cancel order* opens the cancellation's dialog, never as the primary action. */
  readonly cancels?: boolean
}

const CELLS: readonly Cell[] = [
  {
    state: "CREATED",
    role: "buyer",
    actions: ["BUYER_CANCELLATION"],
    primary: null,
    shows: "Do not pay yet",
    pending: [],
    cancels: true,
  },
  {
    state: "CREATED",
    role: "seller",
    actions: ["DEPOSIT_VERIFIED", "SELLER_CANCELLATION"],
    primary: "Create the escrow",
    shows: "You approve two transactions",
    pending: [],
    cancels: true,
  },
  {
    state: "IN_CUSTODY",
    role: "buyer",
    actions: ["PAYMENT_NOTICE", "BUYER_CANCELLATION", "PARTY_DISPUTE"],
    evidence: receiptEvidence,
    primary: "I have paid",
    shows: "Pay by SEPA transfer",
    pending: ["Open dispute"],
    cancels: true,
  },
  {
    state: "IN_CUSTODY",
    role: "seller",
    actions: ["PARTY_DISPUTE"],
    primary: null,
    shows: "The buyer pays into your SEPA transfer account",
    pending: ["Open dispute"],
  },
  {
    state: "PAYMENT_MARKED",
    role: "buyer",
    actions: ["PARTY_DISPUTE"],
    primary: null,
    shows: "Pay by SEPA transfer",
    pending: ["Open dispute"],
  },
  {
    state: "PAYMENT_MARKED",
    role: "seller",
    actions: ["SELLER_CONFIRMATION", "PARTY_DISPUTE"],
    primary: "Confirm and release",
    shows: "A release cannot be undone",
    pending: ["Open dispute"],
  },
  {
    state: "IN_DISPUTE",
    role: "buyer",
    actions: [],
    evidence: disputeEvidence,
    primary: "Send file",
    shows: "Pay by SEPA transfer",
    pending: [],
  },
  {
    state: "IN_DISPUTE",
    role: "seller",
    actions: [],
    evidence: disputeEvidence,
    primary: "Send file",
    shows: "The buyer pays into your SEPA transfer account",
    pending: [],
  },
  {
    state: "IN_DISPUTE",
    role: "arbiter",
    actions: ["ARBITER_FOR_BUYER", "ARBITER_FOR_SELLER"],
    primary: null,
    shows: "Decide this dispute",
    pending: ["Decide for the buyer", "Decide for the seller"],
  },
  ...(["buyer", "seller", "arbiter"] as const).map((role) => ({
    state: "COMPLETED",
    role,
    actions: [],
    primary: null,
    shows: "The buyer received49.35 USDC",
    pending: [],
  })),
  ...(["buyer", "seller", "arbiter"] as const).map((role) => ({
    state: "CANCELLED",
    role,
    actions: [],
    primary: null,
    shows: "Order cancelled",
    pending: [],
  })),
  {
    state: "IN_CUSTODY",
    role: "buyer",
    actions: [],
    isHeld: true,
    evidence: receiptEvidence,
    primary: null,
    shows: "On hold for review",
    pending: [],
  },
  {
    state: "PAYMENT_MARKED",
    role: "seller",
    actions: [],
    isHeld: true,
    primary: null,
    shows: "On hold for review",
    pending: [],
  },
]

describe("FR-028: one primary action per state and role (app-flow §5)", () => {
  it.each(
    CELLS.map((cell) => [
      cell.state,
      cell.role,
      cell.isHeld ? "held" : "",
      cell,
    ])
  )("%s, %s %s", async (state, role, _, cell) => {
    serve(
      orderDetailResponse({
        state,
        role,
        actions: cell.actions,
        isHeld: cell.isHeld ?? false,
        deadlineAt: ["COMPLETED", "CANCELLED", "IN_DISPUTE"].includes(state)
          ? null
          : new Date(Date.now() + 600_000).toISOString(),
        result: state === "COMPLETED" ? tradeResult() : null,
      }),
      { evidence: cell.evidence }
    )
    await showPage()
    await waitFor(() => expect(document.body.textContent).toContain(cell.shows))

    expect(primaryButtons()).toEqual(cell.primary ? [cell.primary] : [])
    const text = document.body.textContent ?? ""
    for (const label of cell.pending) {
      expect(text).toContain(`${label}Not built yet: feature F-0`)
    }
    expect(text.includes("Not built yet: feature F-06")).toBe(false)
    expect(
      screen.queryByRole("button", { name: "Cancel order" }) !== null
    ).toBe(cell.cancels ?? false)
    // F-05 actions are never listed as pending any more.
    expect(text).not.toContain("I have paidNot built yet")
    expect(text).not.toContain("Confirm and releaseNot built yet")
    if (cell.isHeld) {
      expect(
        screen.queryByRole("button", {
          name: /I have paid|Confirm and release/,
        })
      ).toBeNull()
      expect(screen.queryByRole("timer")).toBeNull()
    }
  })
})
