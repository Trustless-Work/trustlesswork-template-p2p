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
  ])("names %s when it is %j", async (name, value) => {
    vi.stubEnv(name, value)

    await expect(import("./env")).rejects.toThrow(name)
  })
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
  })

  it("cannot be loaded where server-only code is rejected", async () => {
    vi.doMock("server-only", () => {
      throw new Error("client bundle")
    })

    await expect(import("./server")).rejects.toThrow()
    await expect(import("./index")).resolves.toBeDefined()
  })
})
