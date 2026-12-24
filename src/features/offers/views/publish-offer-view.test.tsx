// @vitest-environment happy-dom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { ADDRESS, ASSET, createWrapper } from "@/hooks/testing/wallet"
import { http, HttpError } from "@/lib/http"
import { readWallet } from "@/lib/stellar-network"

import { PublishOfferView } from "./publish-offer-view"

const push = vi.hoisted(() => vi.fn())
const router = { push }
vi.mock("next/navigation", () => ({ useRouter: () => router }))
vi.mock("@/lib/stellar-network", () => ({ readWallet: vi.fn() }))

const SAVINGS = {
  id: "01890a5d-ac96-774b-bcce-b302099a8057",
  methodCode: "SEPA",
  fiatCurrency: "EUR",
  label: "Savings",
  maskedValue: "•••• 3000",
}
const SECOND = {
  ...SAVINGS,
  id: "01890a5d-ac96-774b-bcce-b302099a8058",
  label: "Second",
  maskedValue: "•••• 1332",
}
const get = vi.spyOn(http, "get")
const post = vi.spyOn(http, "post")
let accounts: (typeof SAVINGS)[]

function show(isArbiter = false) {
  return render(
    <PublishOfferView
      address={ADDRESS}
      isArbiter={isArbiter}
      asset={ASSET}
      fees={{ protocolFeePercent: "0.3", platformFeePercent: "1" }}
    />,
    { wrapper: createWrapper() }
  )
}

const type = (name: string, value: string) =>
  fireEvent.change(screen.getByLabelText(name), { target: { value } })
const checkbox = (name: RegExp) => screen.findByRole("checkbox", { name })
/** The text, as people do: happy-dom sends a click on the box twice, once more through its label. */
const check = (name: string) =>
  screen.findByText(name).then((text) => fireEvent.click(text))
const publish = () =>
  fireEvent.click(screen.getByRole("button", { name: "Publish offer" }))
const valueOf = (label: string) =>
  screen.getByText(label).nextSibling?.textContent

function fillNumbers() {
  type("Price", "0.92")
  type("Total amount", "100")
  type("Minimum per order", "10")
  type("Maximum per order", "50")
}

const NUMBERS = {
  fiatCurrency: "EUR",
  price: "0.92",
  minAmount: "10",
  maxAmount: "50",
  totalAmount: "100",
  paymentWindowMinutes: 30,
}

beforeEach(() => {
  vi.resetAllMocks()
  accounts = [SAVINGS]
  get.mockImplementation(async () => ({ accounts: [...accounts] }))
  post.mockResolvedValue({})
  vi.mocked(readWallet).mockResolvedValue({
    exists: true,
    xlm: "100",
    hasTrustline: true,
    assetBalance: "25.0000000",
  })
})

afterEach(cleanup)

describe("publishing", () => {
  it("publishes a sell offer with the account of the method", async () => {
    show()
    await check("SEPA transfer")
    fillNumbers()
    fireEvent.click(screen.getByRole("radio", { name: "60" }))
    publish()

    await waitFor(() => expect(push).toHaveBeenCalledWith("/offers"))
    // Until the next page opens, nobody can publish it twice.
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "Publishing…" })
        .disabled
    ).toBe(true)
    expect(post).toHaveBeenCalledExactlyOnceWith("/api/offers", {
      ...NUMBERS,
      direction: "SELL",
      paymentWindowMinutes: 60,
      paymentMethods: [{ methodCode: "SEPA", paymentAccountId: SAVINGS.id }],
    })
  })

  it("publishes a buy offer without asking for an account", async () => {
    accounts = []
    show()
    await screen.findByText("Add an account in EUR first")
    fireEvent.click(screen.getByRole("radio", { name: "Buy USDC" }))
    await check("SEPA transfer")
    await check("Wise")
    fillNumbers()
    publish()

    await waitFor(() => expect(push).toHaveBeenCalled())
    expect(post).toHaveBeenCalledWith("/api/offers", {
      ...NUMBERS,
      direction: "BUY",
      paymentMethods: [
        { methodCode: "SEPA", paymentAccountId: null },
        { methodCode: "WISE", paymentAccountId: null },
      ],
    })
  })

  it("asks a seller without accounts in the currency to add one first", async () => {
    show()
    await checkbox(/SEPA/)
    fireEvent.click(screen.getByRole("radio", { name: /US dollar/ }))
    expect(screen.getByText("Add an account in USD first")).toBeTruthy()
    expect(
      screen
        .getByRole("link", { name: "Go to my profile" })
        .getAttribute("href")
    ).toBe("/profile")
  })

  it("lets a seller choose among the accounts of a method", async () => {
    accounts = [SAVINGS, SECOND]
    show()
    await check("SEPA transfer")
    fireEvent.click(screen.getByRole("radio", { name: /Second/ }))
    fillNumbers()
    publish()
    await waitFor(() => expect(post).toHaveBeenCalled())
    expect(post.mock.lastCall?.[1]).toMatchObject({
      paymentMethods: [{ methodCode: "SEPA", paymentAccountId: SECOND.id }],
    })
  })

  it("forgets the methods when the direction or the currency changes", async () => {
    show()
    await check("SEPA transfer")
    fireEvent.click(screen.getByRole("radio", { name: "Buy USDC" }))
    expect((await checkbox(/SEPA/)).getAttribute("aria-checked")).toBe("false")

    await check("SEPA transfer")
    fireEvent.click(screen.getByRole("radio", { name: /US dollar/ }))
    fireEvent.click(screen.getByRole("radio", { name: /Euro/ }))
    expect((await checkbox(/SEPA/)).getAttribute("aria-checked")).toBe("false")
  })

  it("offers a seller only the accounts of the currency", async () => {
    accounts = [SAVINGS, { ...SECOND, methodCode: "WISE", fiatCurrency: "USD" }]
    show()
    await checkbox(/SEPA/)
    expect(screen.queryByRole("checkbox", { name: /Wise/ })).toBeNull()
  })

  it("says what is wrong with the rules of the server, and sends nothing", async () => {
    show()
    await checkbox(/SEPA/)
    fillNumbers()
    type("Minimum per order", "60")
    publish()

    await screen.findByText("The maximum cannot be below the minimum")
    expect(screen.getByText("Choose at least one payment method")).toBeTruthy()
    expect(post).not.toHaveBeenCalled()

    // Fixing the minimum also clears the problem of the maximum.
    type("Minimum per order", "10")
    await waitFor(() =>
      expect(
        screen.queryByText("The maximum cannot be below the minimum")
      ).toBeNull()
    )
  })

  it("shows the fiat of the limits, both fees and the net while typing", async () => {
    show()
    expect(valueOf("Biggest order")).toBe("— —")
    fillNumbers()
    expect(valueOf("Smallest order")).toBe("9.20 EUR")
    expect(valueOf("Biggest order")).toBe("46.00 EUR")
    expect(valueOf("You receive, if all sells")).toBe("92.00 EUR")
    expect(valueOf("Trustless Work fee, 0.3 %")).toBe("0.15 USDC")
    expect(valueOf("Platform fee, 1 %")).toBe("0.50 USDC")
    expect(valueOf("The buyer receives")).toBe("49.35 USDC")
    expect(screen.getByText("Publishing does not move funds")).toBeTruthy()
  })

  it("warns a seller with a low balance, and lets them publish", async () => {
    show()
    await check("SEPA transfer")
    fillNumbers()
    await screen.findByText("Your wallet has less than this total")
    publish()
    await waitFor(() => expect(post).toHaveBeenCalled())
  })

  it("does not warn a buyer, nor a seller with enough", async () => {
    show()
    await checkbox(/SEPA/)
    fillNumbers()
    const warning = "Your wallet has less than this total"
    await screen.findByText(warning)
    type("Total amount", "25")
    expect(screen.queryByText(warning)).toBeNull()
    type("Total amount", "100")
    fireEvent.click(screen.getByRole("radio", { name: "Buy USDC" }))
    expect(screen.queryByText(warning)).toBeNull()
  })

  it("keeps what was typed when it fails", async () => {
    post.mockRejectedValue(
      new HttpError("Internal", { kind: "network", status: null })
    )
    show()
    await check("SEPA transfer")
    fillNumbers()
    publish()
    await screen.findByText("The server did not answer")
    expect(screen.getByLabelText<HTMLInputElement>("Price").value).toBe("0.92")
    expect(push).not.toHaveBeenCalled()
  })

  it("asks for the methods again when an account is gone", async () => {
    post.mockImplementation(async () => {
      accounts = []
      throw new HttpError("Internal", {
        kind: "conflict",
        status: 409,
        code: "PAYMENT_ACCOUNT_UNAVAILABLE",
      })
    })
    show()
    await check("SEPA transfer")
    fillNumbers()
    publish()
    await screen.findByText("One of your accounts cannot be used")
    await screen.findByText("Add an account in EUR first")
  })

  it("OD-B06: has no form for the arbiter", () => {
    show(true)
    expect(screen.getByText("The arbiter cannot trade")).toBeTruthy()
    expect(screen.queryByRole("button")).toBeNull()
  })
})
