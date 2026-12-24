import { Keypair, StrKey } from "@stellar/stellar-sdk"
import { beforeEach, describe, expect, it, type Mock, vi } from "vitest"

import { createWallets, type WalletsNetwork } from "./wallets-create"

const SETTINGS = {
  NEXT_PUBLIC_STELLAR_NETWORK: "testnet",
  ESCROW_ASSET_CODE: "USDC",
  ESCROW_ASSET_ISSUER:
    "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
}
const SECRET = /S[A-Z2-7]{55}/

let network: {
  fund: Mock<WalletsNetwork["fund"]>
  addTrustline: Mock<WalletsNetwork["addTrustline"]>
}
let lines: string[]
let notes: string[]

const run = (settings: Record<string, string>) =>
  createWallets(settings, network, {
    line: (text) => lines.push(text),
    note: (text) => notes.push(text),
  })

beforeEach(() => {
  network = {
    fund: vi.fn<WalletsNetwork["fund"]>().mockResolvedValue(undefined),
    addTrustline: vi
      .fn<WalletsNetwork["addTrustline"]>()
      .mockResolvedValue("a".repeat(64)),
  }
  lines = []
  notes = []
})

describe("pnpm wallets:create", () => {
  it.each([
    [
      "another network",
      { ...SETTINGS, NEXT_PUBLIC_STELLAR_NETWORK: "mainnet" },
    ],
    ["no network", { ESCROW_ASSET_CODE: "USDC" }],
    ["no asset", { NEXT_PUBLIC_STELLAR_NETWORK: "testnet" }],
  ])("refuses with %s, before creating anything", async (_, settings) => {
    expect(await run(settings)).toBe(false)

    expect(network.fund).not.toHaveBeenCalled()
    expect(network.addTrustline).not.toHaveBeenCalled()
    expect(lines).toEqual([])
    expect(notes.join("\n")).toMatch(/^Refused/)
  })

  it("prints the env lines once, after funding three wallets and the trustline", async () => {
    expect(await run(SETTINGS)).toBe(true)

    expect(lines).toHaveLength(5)
    const [platform, resolver, admin, comment, adminSecret] = lines
    expect(platform).toMatch(/^PLATFORM_WALLET_SECRET_KEY=S[A-Z2-7]{55}$/)
    expect(resolver).toMatch(/^SETTLEMENT_RESOLVER_SECRET_KEY=S[A-Z2-7]{55}$/)
    expect(admin).toMatch(/^ESCROW_ADMIN_ADDRESS=G[A-Z2-7]{55}$/)
    expect(comment).toMatch(/^# Admin secret key: keep it offline/)
    expect(adminSecret).toMatch(/^# ESCROW_ADMIN_SECRET_KEY=S[A-Z2-7]{55}$/)

    const value = (line: string) => line.slice(line.indexOf("=") + 1)
    const platformKey = Keypair.fromSecret(value(platform))
    const resolverKey = Keypair.fromSecret(value(resolver))
    const adminKey = Keypair.fromSecret(value(adminSecret))
    expect(StrKey.isValidEd25519PublicKey(value(admin))).toBe(true)
    expect(adminKey.publicKey()).toBe(value(admin))
    const addresses = [platformKey, resolverKey, adminKey].map((key) =>
      key.publicKey()
    )
    expect(new Set(addresses).size).toBe(3)

    expect(network.fund.mock.calls).toEqual(addresses.map((a) => [a]))
    const [[wallet, asset]] = network.addTrustline.mock.calls
    expect(wallet.publicKey()).toBe(platformKey.publicKey())
    expect(asset).toMatchObject({
      code: "USDC",
      issuer: SETTINGS.ESCROW_ASSET_ISSUER,
    })
  })

  it("shows the addresses and the advice on stderr, never a secret", async () => {
    await run(SETTINGS)
    const stderr = notes.join("\n")

    expect(stderr).not.toMatch(SECRET)
    expect(stderr).toContain("a".repeat(64))
    expect(stderr).toMatch(/admin secret key offline/i)
    for (const line of lines.slice(0, 2)) {
      const address = Keypair.fromSecret(line.split("=")[1]).publicKey()
      expect(stderr).toContain(address)
    }
  })

  it("prints nothing when the network fails", async () => {
    network.addTrustline.mockRejectedValue(new Error("Horizon down"))

    await expect(run(SETTINGS)).rejects.toThrow("Horizon down")
    expect(lines).toEqual([])
  })
})
