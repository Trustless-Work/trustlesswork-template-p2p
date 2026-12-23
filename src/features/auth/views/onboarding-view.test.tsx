// @vitest-environment happy-dom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { useWallet } from "@/hooks/use-wallet"

import { fundWithFriendbot, readWallet } from "../services/stellar.service"
import {
  ADDRESS,
  ASSET,
  createWrapper,
  fakeCavos,
  fakeWallet,
} from "../testing/wallet"
import { OnboardingView } from "./onboarding-view"

const replace = vi.hoisted(() => vi.fn())
const router = { replace }
vi.mock("next/navigation", () => ({ useRouter: () => router }))
vi.mock("@/hooks/use-wallet", () => ({ useWallet: vi.fn() }))
vi.mock("../services/stellar.service", () => ({
  readWallet: vi.fn(),
  fundWithFriendbot: vi.fn(),
}))

const EMPTY = {
  exists: false,
  xlm: "0",
  hasTrustline: false,
  assetBalance: "0",
}
const FUNDED = { ...EMPTY, exists: true, xlm: "10000" }
const READY = { ...FUNDED, hasTrustline: true }

function show(wallet = fakeWallet(), overrides = {}) {
  vi.mocked(useWallet).mockReturnValue(
    fakeCavos({ wallet, ...overrides }) as never
  )
  render(<OnboardingView address={ADDRESS} asset={ASSET} next="/orders" />, {
    wrapper: createWrapper(),
  })
  return wallet
}

const button = (name: string) => screen.findByRole("button", { name })

beforeEach(() => {
  vi.resetAllMocks()
})

afterEach(cleanup)

describe("OnboardingView", () => {
  it("goes from an empty wallet to a ready one, with a link to each transaction", async () => {
    vi.mocked(readWallet).mockResolvedValueOnce(EMPTY).mockResolvedValue(FUNDED)
    vi.mocked(fundWithFriendbot).mockResolvedValue("fund-hash")
    const wallet = show()

    fireEvent.click(await button("Get test XLM"))
    const enable = await button("Enable USDC")
    vi.mocked(readWallet).mockResolvedValue(READY)
    fireEvent.click(enable)

    const next = await screen.findByRole("link", { name: "Continue" })
    expect(next.getAttribute("href")).toBe("/orders")
    expect(wallet.addTrustline).toHaveBeenCalledWith(ASSET)
    const proofs = screen.getAllByRole("link", { name: /View transaction/ })
    expect(proofs.map((link) => link.getAttribute("href"))).toEqual([
      "https://stellar.expert/explorer/testnet/tx/fund-hash",
      "https://stellar.expert/explorer/testnet/tx/trustline-hash",
    ])
    expect(replace).not.toHaveBeenCalled()
  })

  it("shows only what is missing", async () => {
    vi.mocked(readWallet).mockResolvedValue(FUNDED)
    show()

    await button("Enable USDC")
    expect(screen.queryByText("Fund your account")).toBeNull()
  })

  it("skips a wallet that is ready", async () => {
    vi.mocked(readWallet).mockResolvedValue(READY)
    show()

    await waitFor(() => expect(replace).toHaveBeenCalledWith("/orders"))
  })

  it("activates the account first when the kit does not know it yet", async () => {
    vi.mocked(readWallet).mockResolvedValue(FUNDED)
    const wallet = show(fakeWallet({ status: "undeployed" }))

    fireEvent.click(await button("Enable USDC"))

    await waitFor(() => expect(wallet.addTrustline).toHaveBeenCalled())
    expect(wallet.create.mock.invocationCallOrder[0]).toBeLessThan(
      wallet.addTrustline.mock.invocationCallOrder[0] ?? 0
    )
  })

  it("explains a step that failed and lets it be retried", async () => {
    vi.mocked(readWallet).mockResolvedValue(EMPTY)
    vi.mocked(fundWithFriendbot).mockRejectedValueOnce(
      new Error("Failed to fetch")
    )
    show()

    fireEvent.click(await button("Get test XLM"))

    expect((await screen.findByRole("alert")).textContent).toMatch(
      /did not answer/
    )
    expect((await button("Get test XLM")).hasAttribute("disabled")).toBe(false)
  })

  it("says that the network did not answer instead of inventing missing steps", async () => {
    vi.mocked(readWallet).mockRejectedValue(new Error("down"))
    show()

    await screen.findByRole("alert")
    expect(screen.queryByText("Fund your account")).toBeNull()
    await button("Try again")
  })
})
