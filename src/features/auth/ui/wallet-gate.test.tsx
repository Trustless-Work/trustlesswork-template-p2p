// @vitest-environment happy-dom
import { cleanup, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { readWallet } from "../services/stellar.service"
import { ADDRESS, ASSET, createWrapper } from "../testing/wallet"
import { WalletGate } from "./wallet-gate"

const replace = vi.hoisted(() => vi.fn())
const router = { replace }
vi.mock("next/navigation", () => ({ useRouter: () => router }))
vi.mock("../services/stellar.service", () => ({ readWallet: vi.fn() }))

function show() {
  render(
    <WalletGate address={ADDRESS} asset={ASSET}>
      <p>Section</p>
    </WalletGate>,
    { wrapper: createWrapper() }
  )
}

beforeEach(() => {
  vi.resetAllMocks()
  window.history.replaceState({}, "", "/orders?tab=open")
})

afterEach(cleanup)

describe("WalletGate", () => {
  it("sends a wallet with missing steps to prepare it, and back later", async () => {
    vi.mocked(readWallet).mockResolvedValue({
      exists: true,
      xlm: "100",
      hasTrustline: false,
      assetBalance: "0",
    })
    show()

    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith(
        "/onboarding?next=%2Forders%3Ftab%3Dopen"
      )
    )
    expect(screen.queryByText("Section")).toBeNull()
  })

  it("keeps the section when the network does not answer", async () => {
    vi.mocked(readWallet).mockRejectedValue(new Error("down"))
    show()

    await waitFor(() => expect(readWallet).toHaveBeenCalled())
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(screen.getByText("Section")).toBeTruthy()
    expect(replace).not.toHaveBeenCalled()
  })
})
