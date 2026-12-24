// @vitest-environment happy-dom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import type { ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { createWrapper } from "@/hooks/testing/wallet"
import { http, HttpError } from "@/lib/http"
import { orderQueryKeys } from "@/lib/query-keys"

import { EscrowPanelView } from "./escrow-panel-view"

const get = vi.spyOn(http, "get")

const CONTRACT = "CDSLTSYKNNIKMX67VZNAVRLTRBCTTJ5NP6KHPLKPNCRPTKK2RCSVPDM3"
const SELLER = "GDZSKLQBZ7MU3VOBM4HQ6KXLNCYL7DGF3GYES4CZ2W3BKHZGPK4V576H"
const BUYER = "GB7734Z3XAJUTYYNOIFF32LFLZIOCDL4D53XSVFZGH7NTKHW3VK4RT4A"
const ARBITER = "GDG52IC4YKER5XGQDVGIS6TLVBNHG2DNEI2RJGOQQOFX2ES7MLWV23KA"
const RESOLVER = "GDJSTKZQHENQ3NIR74KKZ666WVHRZXG2XFANKAWUL3VGRFTEEJ6PYGPJ"
const STRANGER = "GB523Q5UNYQ2W7YQ5BEQHWM25HQX4JZB5GQNPPWO7FRIWRGDPSW6XC2A"
const HASH = "95751e2e7bb8d7bee06d3c808a705edbdb4efbcf6dffd214aa899efb572c8957"

function panel(overrides: Record<string, unknown> = {}) {
  return {
    exists: true,
    contractId: CONTRACT,
    assetCode: "USDC",
    status: "released",
    amount: "1.2340206",
    balance: "0",
    milestone: {
      description: "Buyer pays seller off-chain",
      status: "pending",
      approved: true,
    },
    roles: [
      { role: "approver", address: SELLER, name: "seller" },
      { role: "serviceProvider", address: BUYER, name: "buyer" },
      { role: "releaseSigner", address: SELLER, name: "seller" },
      { role: "disputeResolver", address: ARBITER, name: "arbiter" },
      {
        role: "disputeResolver",
        address: RESOLVER,
        name: "settlementResolver",
      },
      { role: "admin", address: STRANGER, name: "unknown" },
    ],
    deposits: [
      {
        from: SELLER,
        fromName: "seller",
        amount: "1.7340267",
        txHash: HASH,
        at: "2026-12-24T09:28:09.000Z",
      },
    ],
    depositsHasMore: false,
    viewerUrl: `https://viewer.trustlesswork.com/${CONTRACT}`,
    explorerUrl: `https://stellar.expert/explorer/testnet/contract/${CONTRACT}`,
    ...overrides,
  }
}

const show = () =>
  render(<EscrowPanelView orderId="o1" />, { wrapper: createWrapper() })

const unavailable = new HttpError(
  "Trustless Work has not indexed this escrow yet. Try again in a moment.",
  { kind: "server", status: 503, code: "ESCROW_UNAVAILABLE" }
)

beforeEach(() => {
  vi.resetAllMocks()
})
afterEach(cleanup)

describe("escrow panel", () => {
  it("shows a skeleton while it loads", () => {
    get.mockReturnValue(new Promise(() => {}))
    show()
    expect(screen.getByRole("status").textContent).toBe("Loading the escrow")
    expect(get).toHaveBeenCalledWith("/api/orders/o1/escrow", {
      signal: expect.any(AbortSignal),
    })
  })

  it("says there is no escrow until the seller deposits", async () => {
    get.mockResolvedValue({ exists: false })
    show()
    expect(await screen.findByText("No escrow yet")).toBeTruthy()
  })

  it("shows the live escrow with named wallets, deposits and links", async () => {
    get.mockResolvedValue(panel())
    show()
    await screen.findByText("released")

    const text = document.body.textContent ?? ""
    expect(text).toContain("1.2340206 USDC")
    expect(text).toContain("0.00 USDC")
    expect(text).toContain("CDSL…PDM3")
    expect(text).toContain("pending · approved")
    // One row per wallet; the arbiter and the settlement resolver apart.
    const [roles] = screen.getAllByRole("list")
    const rows = within(roles as HTMLElement).getAllByRole("listitem")
    expect(rows.map((row) => row.textContent?.split("GD")[0])).toEqual([
      expect.stringMatching(/^Sellerapprover, release signer/),
      expect.stringMatching(/^Buyerservice provider/),
      expect.stringMatching(/^Arbiterdispute resolver/),
      expect.stringMatching(/^Settlement resolverdispute resolver/),
      expect.stringMatching(/^Unknown walletadmin/),
    ])
    expect(text).toContain("1.7340267 USDC")
    expect(text).toContain("From seller")

    const link = (name: string) =>
      screen.getByRole("link", { name: new RegExp(name) }).getAttribute("href")
    expect(link("Open in the escrow viewer")).toBe(
      `https://viewer.trustlesswork.com/${CONTRACT}`
    )
    expect(link("View on Stellar Expert")).toBe(
      `https://stellar.expert/explorer/testnet/contract/${CONTRACT}`
    )
    expect(link("View transaction")).toBe(
      `https://stellar.expert/explorer/testnet/tx/${HASH}`
    )
    expect(link("GDZS…576H")).toBe(
      `https://stellar.expert/explorer/testnet/account/${SELLER}`
    )
  })

  it("shows on-chain text as text, never as markup", async () => {
    const markup = '<img src=x onerror="alert(1)"><b>bold</b>'
    get.mockResolvedValue(
      panel({
        status: markup,
        milestone: { description: markup, status: markup, approved: false },
      })
    )
    show()
    await screen.findAllByText(markup)

    expect(document.querySelector("img, b")).toBeNull()
    expect(document.body.textContent).toContain(`${markup} · not approved`)
  })

  it("says when there are more deposits than shown, and when there are none", async () => {
    get.mockResolvedValue(panel({ deposits: [], depositsHasMore: true }))
    show()
    expect(await screen.findByText("No deposits yet.")).toBeTruthy()
    expect(
      screen.getByText("The escrow viewer lists the other deposits.")
    ).toBeTruthy()
  })

  it("a Trustless Work failure: its reason and a retry that works", async () => {
    get.mockRejectedValueOnce(unavailable)
    show()
    const alert = await screen.findByRole("alert")
    expect(alert.textContent).toContain("We could not read the escrow")
    expect(alert.textContent).toContain("has not indexed this escrow yet")

    get.mockResolvedValueOnce(panel())
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    expect(await screen.findByText("released")).toBeTruthy()
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it("a network failure does not show the words of somebody else", async () => {
    get.mockRejectedValueOnce(
      new HttpError("upstream said something", {
        kind: "network",
        status: null,
      })
    )
    show()
    const alert = await screen.findByRole("alert")
    expect(alert.textContent).toContain("Check your connection.")
    expect(alert.textContent).not.toContain("upstream")
  })

  it("an answer that is not a panel is an error, not a broken panel", async () => {
    get.mockResolvedValueOnce(panel({ viewerUrl: "javascript:alert(1)" }))
    show()
    expect(await screen.findByRole("alert")).toBeTruthy()
    expect(screen.queryByRole("link")).toBeNull()
  })

  it("is read again when the order's state changes, whoever moved it", async () => {
    // The order room shows the deposit steps only in CREATED: on IN_CUSTODY they unmount, so the panel
    // cannot rely on them. Here the order query moves first, as when its own poll, another tab or the
    // server does it.
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    client.setQueryData(orderQueryKeys.detail("o1"), {
      id: "o1",
      state: "CREATED",
    })
    get.mockResolvedValueOnce(panel({ balance: "0", deposits: [] }))
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    )
    render(<EscrowPanelView orderId="o1" />, { wrapper })
    expect(await screen.findByText("No deposits yet.")).toBeTruthy()
    expect(get).toHaveBeenCalledTimes(1)

    get.mockResolvedValueOnce(panel({ balance: "1.7340267" }))
    client.setQueryData(orderQueryKeys.detail("o1"), {
      id: "o1",
      state: "IN_CUSTODY",
    })

    expect(await screen.findByText(/From seller/)).toBeTruthy()
    expect(get).toHaveBeenCalledTimes(2)
    // The panel already shown stays while it is read again: no skeleton flash.
    expect(screen.queryByText("Loading the escrow")).toBeNull()
  })

  it("an order that does not change does not read Trustless Work again", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    client.setQueryData(orderQueryKeys.detail("o1"), {
      id: "o1",
      state: "IN_CUSTODY",
    })
    get.mockResolvedValue(panel())
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    )
    render(<EscrowPanelView orderId="o1" />, { wrapper })
    await screen.findByText(/From seller/)
    client.setQueryData(orderQueryKeys.detail("o1"), {
      id: "o1",
      state: "IN_CUSTODY",
      now: "later",
    })
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(get).toHaveBeenCalledTimes(1)
  })
})
