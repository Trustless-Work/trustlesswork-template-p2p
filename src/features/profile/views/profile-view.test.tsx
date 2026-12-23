// @vitest-environment happy-dom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import {
  ADDRESS,
  ASSET,
  createWrapper,
  fakeCavos,
  fakeWallet,
  status,
} from "@/hooks/testing/wallet"
import { useWallet } from "@/hooks/use-wallet"
import { http, HttpError } from "@/lib/http"
import { readWallet } from "@/lib/stellar-network"

import { ProfileView } from "./profile-view"

const refresh = vi.hoisted(() => vi.fn())
const router = { refresh }
vi.mock("next/navigation", () => ({ useRouter: () => router }))
vi.mock("@/hooks/use-wallet", () => ({ useWallet: vi.fn() }))
vi.mock("@/lib/stellar-network", () => ({ readWallet: vi.fn() }))

const SAVINGS = {
  id: "a1",
  methodCode: "SEPA",
  fiatCurrency: "EUR",
  label: "Savings",
  maskedValue: "•••• 3000",
}
const DETAILS = { holder: "Ana Pérez", iban: "DE89370400440532013000" }
const WALLET = {
  exists: true,
  xlm: "9999.9999900",
  hasTrustline: true,
  assetBalance: "25.0000000",
}

/** What the server has. */
let accounts: (typeof SAVINGS)[]
const patch = vi.spyOn(http, "patch")
const post = vi.spyOn(http, "post")
const get = vi.spyOn(http, "get")

function failure(kind: "not_found" | "conflict" | "network", code?: string) {
  return new HttpError("Internal text", { kind, status: null, code })
}

function show({ cavos = {}, displayName = null as string | null } = {}) {
  vi.mocked(useWallet).mockReturnValue(
    fakeCavos({ wallet: fakeWallet(), ...cavos }) as never
  )
  return render(
    <ProfileView
      address={ADDRESS}
      displayName={displayName}
      asset={ASSET}
      signOut={<button>Sign out</button>}
    />,
    { wrapper: createWrapper() }
  )
}

const button = (name: string | RegExp) =>
  screen.getByRole<HTMLButtonElement>("button", { name })
const input = (name: string | RegExp) =>
  screen.getByLabelText<HTMLInputElement>(name)
const type = (name: string | RegExp, value: string) =>
  fireEvent.change(input(name), { target: { value } })

beforeEach(() => {
  vi.resetAllMocks()
  accounts = [SAVINGS]
  vi.mocked(readWallet).mockResolvedValue(WALLET)
  get.mockImplementation(async (path) =>
    path === "/api/payment-accounts"
      ? { accounts: [...accounts] }
      : { ...SAVINGS, details: DETAILS }
  )
})

afterEach(cleanup)

describe("payment accounts", () => {
  it("says that there are none, and adds the first one", async () => {
    accounts = []
    post.mockImplementation(async () => {
      accounts = [SAVINGS]
      return SAVINGS
    })
    show()
    await screen.findByText("No accounts yet")

    fireEvent.click(button("Add account"))
    expect(document.activeElement?.textContent).toBe("New account")
    type("Account holder", " Ana Pérez ")
    type("IBAN", "de89 3704 0044 0532 0130 00")
    type("Label", "Savings")
    fireEvent.click(button("Save account"))

    await screen.findByText("•••• 3000")
    expect(post).toHaveBeenCalledWith("/api/payment-accounts", {
      methodCode: "SEPA",
      fiatCurrency: "EUR",
      label: "Savings",
      details: DETAILS,
    })
    await waitFor(() =>
      expect(document.activeElement).toBe(button("Add account"))
    )
  })

  it("offers only the methods of the currency, with their own fields", async () => {
    show()
    await screen.findByText("Savings")
    fireEvent.click(button("Add account"))
    const methods = () =>
      within(screen.getByRole("radiogroup", { name: "Payment method" }))
        .getAllByRole("radio")
        .map((radio) => radio.closest("label")?.textContent)
    expect(methods()).toEqual(["SEPA transfer", "Wise"])
    type("Account holder", "Ana Pérez")

    fireEvent.click(screen.getByRole("radio", { name: /US dollar/ }))
    expect(methods()).toEqual(["US bank transfer (ACH)", "Wise"])
    expect(screen.queryByLabelText("IBAN")).toBeNull()
    expect(input("Routing number")).toBeTruthy()
    expect(input("Account holder").value).toBe("Ana Pérez")

    fireEvent.click(screen.getByRole("radio", { name: "Wise" }))
    fireEvent.click(screen.getByRole("radio", { name: /Euro/ }))
    expect(input("Email of the Wise account")).toBeTruthy()
  })

  it("says what is wrong and sends nothing", async () => {
    show()
    await screen.findByText("Savings")
    fireEvent.click(button("Add account"))
    type("Account holder", "Ana")
    type("IBAN", "DE00")
    fireEvent.click(button("Save account"))

    await screen.findByText("Enter a valid IBAN of a SEPA country")
    expect(screen.getByText("Use 1 to 40 characters")).toBeTruthy()
    expect(post).not.toHaveBeenCalled()
  })

  it("keeps what was typed when saving fails", async () => {
    post.mockRejectedValue(failure("network"))
    show()
    await screen.findByText("Savings")
    fireEvent.click(button("Add account"))
    type("Account holder", "Ana Pérez")
    type("IBAN", DETAILS.iban)
    type("Label", "Second")
    fireEvent.click(button("Save account"))

    await screen.findByText("The server did not answer")
    expect(screen.queryByText("Internal text")).toBeNull()
    expect(input("IBAN").value).toBe(DETAILS.iban)
  })

  it("edits the label and the details, not the method", async () => {
    patch.mockResolvedValue(SAVINGS)
    show()
    fireEvent.click(await screen.findByRole("button", { name: "Edit Savings" }))
    await screen.findByText("Edit Savings")

    expect(input("IBAN").value).toBe(DETAILS.iban)
    expect(screen.queryByRole("radio")).toBeNull()
    expect(button("Add account").disabled).toBe(true)
    type("Label", "Main")
    fireEvent.click(button("Save account"))

    await waitFor(() =>
      expect(document.activeElement).toBe(button("Edit Savings"))
    )
    expect(patch).toHaveBeenCalledWith("/api/payment-accounts/a1", {
      label: "Main",
      details: DETAILS,
    })
  })

  it("asks before archiving", async () => {
    show()
    fireEvent.click(
      await screen.findByRole("button", { name: "Archive Savings" })
    )
    expect(document.activeElement).toBe(button("Keep it"))
    fireEvent.click(button("Keep it"))

    expect(document.activeElement).toBe(button("Archive Savings"))
    expect(post).not.toHaveBeenCalled()
  })

  it("archives, and can add another afterwards", async () => {
    post.mockImplementation(async () => {
      accounts = []
      return null
    })
    show()
    fireEvent.click(
      await screen.findByRole("button", { name: "Archive Savings" })
    )
    fireEvent.click(button("Yes, archive"))

    await screen.findByText("No accounts yet")
    expect(post).toHaveBeenCalledWith("/api/payment-accounts/a1/archive")
    await waitFor(() =>
      expect(document.activeElement?.textContent).toBe("Payment accounts")
    )
    expect(button("Add account").disabled).toBe(false)
  })

  it("explains why an account in use is not archived", async () => {
    post.mockRejectedValue(failure("conflict", "PAYMENT_ACCOUNT_IN_USE"))
    show()
    fireEvent.click(
      await screen.findByRole("button", { name: "Archive Savings" })
    )
    fireEvent.click(button("Yes, archive"))

    await screen.findByText("An active offer uses this account")
    expect(screen.getByText("Savings")).toBeTruthy()
  })

  it("updates the list when another tab archived the account", async () => {
    post.mockImplementation(async () => {
      accounts = []
      throw failure("not_found", "PAYMENT_ACCOUNT_NOT_FOUND")
    })
    show()
    fireEvent.click(
      await screen.findByRole("button", { name: "Archive Savings" })
    )
    fireEvent.click(button("Yes, archive"))

    await screen.findByText("No accounts yet")
    expect(button("Add account").disabled).toBe(false)
  })

  it("is not blocked when the open account disappears by itself", async () => {
    show()
    fireEvent.click(
      await screen.findByRole("button", { name: "Archive Savings" })
    )
    expect(button("Add account").disabled).toBe(true)

    accounts = []
    window.dispatchEvent(new Event("visibilitychange"))

    await screen.findByText("No accounts yet")
    expect(button("Add account").disabled).toBe(false)
  })

  it("offers to try again when the list does not load", async () => {
    get.mockRejectedValueOnce(failure("not_found"))
    show()
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }))

    await screen.findByText("Savings")
  })
})

describe("display name", () => {
  it("shows the short address without a name, and saves one", async () => {
    patch.mockResolvedValue({ displayName: "Ana" })
    show()
    expect(screen.getByText("GBBD…FLA5")).toBeTruthy()

    type("Display name", "  Ana ")
    fireEvent.click(button("Save name"))

    await screen.findByText("Ana")
    expect(patch).toHaveBeenCalledWith("/api/me", { displayName: "Ana" })
    expect(refresh).toHaveBeenCalled()
  })

  it("removes the name when it is empty", async () => {
    patch.mockResolvedValue({ displayName: null })
    show({ displayName: "Ana" })
    type("Display name", " ")
    fireEvent.click(button("Save name"))

    await screen.findByText("GBBD…FLA5")
    expect(patch).toHaveBeenCalledWith("/api/me", { displayName: null })
  })

  it("rejects a name that is too short", async () => {
    show()
    type("Display name", "A")
    fireEvent.click(button("Save name"))

    await screen.findByText("Use 2 to 40 characters")
    expect(patch).not.toHaveBeenCalled()
  })
})

describe("wallet", () => {
  it("shows the address and the balances", async () => {
    show()

    expect(screen.getByText(ADDRESS)).toBeTruthy()
    await screen.findByText("9999.99999")
    expect(screen.getByText("25.00")).toBeTruthy()
    expect(screen.getByText("Yes")).toBeTruthy()
  })

  it("limits a network failure to the balances", async () => {
    vi.mocked(readWallet).mockRejectedValueOnce(new Error("down"))
    show()

    await screen.findByText("The Stellar network did not answer")
    expect(await screen.findByText("Savings")).toBeTruthy()
    fireEvent.click(button("Try again"))
    await screen.findByText("25.00")
  })

  it("adds a passkey only where it can", async () => {
    const enrollPasskeyDefault = vi.fn(async () => {})
    show({ cavos: { passkeySupported: true, enrollPasskeyDefault } })
    fireEvent.click(button("Add a passkey"))
    await waitFor(() => expect(enrollPasskeyDefault).toHaveBeenCalled())
    cleanup()

    const others = [
      { passkeySupported: false },
      { passkeySupported: true, wallet: null },
      { passkeySupported: true, isLoading: true },
      {
        passkeySupported: true,
        walletStatus: status({ needsDeviceApproval: true }),
      },
      { passkeySupported: true, walletStatus: status({ hasPasskey: true }) },
    ]
    for (const cavos of others) {
      show({ cavos })
      expect(screen.queryByRole("button", { name: "Add a passkey" })).toBeNull()
      cleanup()
    }
  })
})
