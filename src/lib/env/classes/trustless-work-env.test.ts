import { Keypair } from "@stellar/stellar-sdk"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

beforeEach(() => {
  vi.resetModules()
})

afterEach(() => {
  vi.unstubAllEnvs()
})

/** The key belongs to the escrow settings, which go all together or none (#47). */
function stubEscrowSettings(apiKey: string): void {
  vi.stubEnv("TRUSTLESS_WORK_API_KEY", apiKey)
  vi.stubEnv("PLATFORM_WALLET_SECRET_KEY", Keypair.random().secret())
  vi.stubEnv("SETTLEMENT_RESOLVER_SECRET_KEY", Keypair.random().secret())
  vi.stubEnv("ESCROW_ADMIN_ADDRESS", Keypair.random().publicKey())
  vi.stubEnv("ARBITER_WALLET_ADDRESS", Keypair.random().publicKey())
}

async function failure(): Promise<string> {
  const error: unknown = await import("../env").then(
    () => "no error",
    (cause: unknown) => cause
  )
  return String(error)
}

describe("serverEnv.trustlessWork", () => {
  it("uses the beta host and no key when nothing is set", async () => {
    vi.stubEnv("TRUSTLESS_WORK_API_URL", "")
    vi.stubEnv("TRUSTLESS_WORK_API_KEY", "")
    const { serverEnv } = await import("../server")

    expect(serverEnv.trustlessWork.apiUrl).toBe(
      "https://beta.api.trustlesswork.com"
    )
    expect(serverEnv.trustlessWork.apiKey).toBeUndefined()
  })

  it("exposes a configured key", async () => {
    stubEscrowSettings("key-id.key-secret")
    const { serverEnv } = await import("../server")

    expect(serverEnv.trustlessWork.apiKey).toBe("key-id.key-secret")
  })

  it.each(["beta.api.trustlesswork.com", "http://beta.api.trustlesswork.com"])(
    "names TRUSTLESS_WORK_API_URL when it is %j",
    async (value) => {
      vi.stubEnv("TRUSTLESS_WORK_API_URL", value)

      await expect(import("../env")).rejects.toThrow("TRUSTLESS_WORK_API_URL")
    }
  )

  // The whole group is set and valid: only the format of the key can refuse it.
  it.each(["no-dot", "a.b.c"])(
    "refuses the key %j for its format",
    async (value) => {
      stubEscrowSettings(value)

      const error = await failure()

      expect(error).toContain("TRUSTLESS_WORK_API_KEY: Must be <id>.<secret>")
      expect(error).not.toContain("all together or none")
    }
  )

  it("never shows the value of an invalid key", async () => {
    stubEscrowSettings("leaked secret")

    const error = await failure()

    expect(error).toContain("TRUSTLESS_WORK_API_KEY: Must be <id>.<secret>")
    expect(error).not.toContain("leaked secret")
  })
})
