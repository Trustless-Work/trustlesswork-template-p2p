import { beforeEach, describe, expect, it, vi } from "vitest"

import { http, HttpError } from "@/lib/http"

import { hasEnoughXlm, isWalletReady } from "@/helpers/wallet-readiness.helper"
import { fundWithFriendbot, readWallet } from "./stellar-network"

vi.mock("@/lib/http", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/http")>()),
  http: { get: vi.fn() },
}))

const asset = { code: "USDC", issuer: "GISSUER" }
const native = { asset_type: "native", balance: "9999.5000000" }
const line = {
  asset_type: "credit_alphanum4",
  asset_code: "USDC",
  asset_issuer: "GISSUER",
  balance: "20.0000000",
}

function answer(balances: unknown[]) {
  vi.mocked(http.get).mockResolvedValue({ balances })
}

beforeEach(() => {
  vi.resetAllMocks()
})

describe("readWallet", () => {
  it("is ready with XLM and the trustline", async () => {
    answer([line, native])
    const wallet = await readWallet("GA", asset)

    expect(wallet).toEqual({
      exists: true,
      xlm: "9999.5000000",
      hasTrustline: true,
      assetBalance: "20.0000000",
    })
    expect(isWalletReady(wallet)).toBe(true)
  })

  it("does not accept an asset with the same code from another issuer", async () => {
    answer([native, { ...line, asset_issuer: "GFAKE" }])
    const wallet = await readWallet("GA", asset)

    expect(wallet.hasTrustline).toBe(false)
    expect(isWalletReady(wallet)).toBe(false)
  })

  it("an account created without XLM is not funded", async () => {
    answer([{ ...native, balance: "0.0000000" }, line])
    const wallet = await readWallet("GA", asset)

    expect(hasEnoughXlm(wallet)).toBe(false)
    expect(isWalletReady(wallet)).toBe(false)
  })

  it("an account that does not exist is a wallet to prepare, not an error", async () => {
    vi.mocked(http.get).mockRejectedValue(
      new HttpError("x", { kind: "not_found", status: 404 })
    )

    await expect(readWallet("GA", asset)).resolves.toMatchObject({
      exists: false,
      hasTrustline: false,
    })
  })

  it("a network that does not answer is an error, not a missing wallet", async () => {
    vi.mocked(http.get).mockRejectedValue(
      new HttpError("x", { kind: "network", status: null })
    )

    await expect(readWallet("GA", asset)).rejects.toThrow()
  })
})

describe("fundWithFriendbot", () => {
  it("returns the transaction", async () => {
    vi.mocked(http.get).mockResolvedValue({ hash: "abc" })
    await expect(fundWithFriendbot("GA")).resolves.toBe("abc")
  })

  it("does not fail when the account was already funded", async () => {
    vi.mocked(http.get).mockRejectedValue(
      new HttpError("x", { kind: "validation", status: 400 })
    )
    await expect(fundWithFriendbot("GA")).resolves.toBeNull()
  })

  it("fails when friendbot is limited or down", async () => {
    vi.mocked(http.get).mockRejectedValue(
      new HttpError("x", { kind: "rate_limited", status: 429 })
    )
    await expect(fundWithFriendbot("GA")).rejects.toThrow()
  })
})
