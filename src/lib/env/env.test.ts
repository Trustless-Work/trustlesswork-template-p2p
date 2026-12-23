import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

beforeEach(() => {
  vi.resetModules()
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.doUnmock("server-only")
})

describe("environment validation", () => {
  it("accepts the documented values", async () => {
    await expect(import("./env")).resolves.toBeDefined()
  })

  it.each([
    ["NEXT_PUBLIC_APP_URL", undefined],
    ["NEXT_PUBLIC_APP_URL", ""],
    ["NEXT_PUBLIC_APP_URL", "localhost:3000"],
    ["NEXT_PUBLIC_STELLAR_NETWORK", undefined],
    ["NEXT_PUBLIC_STELLAR_NETWORK", "mainnet"],
    ["NODE_ENV", "staging"],
    ["DATABASE_URL", undefined],
    ["DATABASE_URL", "mysql://p2p:p2p@localhost:3306/p2p"],
    ["DATA_ENCRYPTION_KEY", undefined],
    ["DATA_ENCRYPTION_KEY", "not base64!"],
    ["DATA_ENCRYPTION_KEY", Buffer.alloc(16).toString("base64")],
    ["DATA_ENCRYPTION_KEY", Buffer.alloc(33).toString("base64")],
  ])("names %s when it is %j", async (name, value) => {
    vi.stubEnv(name, value)

    await expect(import("./env")).rejects.toThrow(name)
  })
})

it("never shows the value of an invalid secret", async () => {
  vi.stubEnv("DATABASE_URL", "mysql://admin:hunter2@db/p2p")
  vi.stubEnv("DATA_ENCRYPTION_KEY", "c2hvcnQta2V5")

  const error: unknown = await import("./env").catch((cause) => cause)

  expect(String(error)).toContain("DATABASE_URL")
  expect(String(error)).not.toMatch(/hunter2|c2hvcnQta2V5/)
})

describe("clientEnv", () => {
  it("exposes the public values", async () => {
    const { clientEnv } = await import("./index")

    expect(clientEnv.app.url).toBe("http://localhost:3000")
    expect(clientEnv.stellar.network).toBe("testnet")
  })
})

describe("serverEnv", () => {
  it("exposes the server values", async () => {
    const { serverEnv } = await import("./server")

    expect(serverEnv.runtime.nodeEnv).toBe("test")
    expect(serverEnv.database.url).toMatch(/^postgresql:/)
    expect(serverEnv.encryption.dataKey).toHaveLength(32)
  })

  it("cannot be loaded where server-only code is rejected", async () => {
    vi.doMock("server-only", () => {
      throw new Error("client bundle")
    })

    await expect(import("./server")).rejects.toThrow()
    await expect(import("./index")).resolves.toBeDefined()
  })
})
