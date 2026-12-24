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
    ["NEXT_PUBLIC_CAVOS_APP_SALT", undefined],
    ["NEXT_PUBLIC_CAVOS_ENVIRONMENT", undefined],
    ["NEXT_PUBLIC_CAVOS_ENVIRONMENT", "testnet"],
    ["ESCROW_ASSET_CODE", undefined],
    ["ESCROW_ASSET_CODE", "US DC"],
    ["ESCROW_ASSET_ISSUER", undefined],
    ["ESCROW_ASSET_ISSUER", "GABC"],
    ["ARBITER_WALLET_ADDRESS", "GABC"],
    ["PLATFORM_FEE_PERCENT", undefined],
    ["PLATFORM_FEE_PERCENT", "1.234"],
    ["PLATFORM_FEE_PERCENT", "-1"],
    ["PLATFORM_FEE_PERCENT", "99.01"],
    ["S3_ENDPOINT", undefined],
    ["S3_ENDPOINT", "localhost:9090"],
    ["S3_REGION", undefined],
    ["S3_BUCKET", undefined],
    ["S3_BUCKET", "Evidence_Bucket"],
    ["S3_ACCESS_KEY_ID", undefined],
    ["S3_SECRET_ACCESS_KEY", undefined],
  ])("names %s when it is %j", async (name, value) => {
    vi.stubEnv(name, value)

    await expect(import("./env")).rejects.toThrow(name)
  })

  it.each(["NEXT_PUBLIC_CAVOS_APP_ID", "ARBITER_WALLET_ADDRESS"])(
    "starts without %s",
    async (name) => {
      vi.stubEnv(name, "")

      await expect(import("./env")).resolves.toBeDefined()
    }
  )
})

it("never shows the value of an invalid secret", async () => {
  vi.stubEnv("DATABASE_URL", "mysql://admin:hunter2@db/p2p")
  vi.stubEnv("DATA_ENCRYPTION_KEY", "c2hvcnQta2V5")
  vi.stubEnv("S3_ENDPOINT", "ftp://storage-secret-host")

  const error: unknown = await import("./env").catch((cause) => cause)

  expect(String(error)).toContain("DATABASE_URL")
  expect(String(error)).toContain("S3_ENDPOINT")
  expect(String(error)).not.toMatch(/hunter2|c2hvcnQta2V5|storage-secret-host/)
})

describe("clientEnv", () => {
  it("exposes the public values", async () => {
    const { clientEnv } = await import("./index")

    expect(clientEnv.app.url).toBe("http://localhost:3000")
    expect(clientEnv.stellar.network).toBe("testnet")
    expect(clientEnv.cavos.appId).toBe("unit-test-app")
    expect(clientEnv.cavos.appSalt).toBe("unit-test-salt")
    expect(clientEnv.cavos.environment).toBe("development")
  })
})

describe("serverEnv", () => {
  it("exposes the server values", async () => {
    const { serverEnv } = await import("./server")

    expect(serverEnv.runtime.nodeEnv).toBe("test")
    expect(serverEnv.database.url).toMatch(/^postgresql:/)
    expect(serverEnv.encryption.dataKey).toHaveLength(32)
    expect(serverEnv.escrow.asset.code).toBe("USDC")
    expect(serverEnv.escrow.asset.issuer).toMatch(/^G/)
    expect(serverEnv.escrow.arbiterAddress).toBeUndefined()
    expect(serverEnv.storage).toMatchObject({
      endpoint: "http://localhost:1",
      region: "us-east-1",
      bucket: "unit-test",
      credentials: { accessKeyId: "unit", secretAccessKey: "unit" },
    })
  })

  it("cannot be loaded where server-only code is rejected", async () => {
    vi.doMock("server-only", () => {
      throw new Error("client bundle")
    })

    await expect(import("./server")).rejects.toThrow()
    await expect(import("./index")).resolves.toBeDefined()
  })
})
