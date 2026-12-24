import { Keypair } from "@stellar/stellar-sdk"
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
    // Trustless Work refuses decimals (TW-API-7): no escrow could be created.
    ["PLATFORM_FEE_PERCENT", "1.5"],
    ["PLATFORM_FEE_PERCENT", "1.0"],
    ["PLATFORM_FEE_PERCENT", "100"],
    ["PLATFORM_FEE_PERCENT", "01"],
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

  it.each(["0", "1", "99"])(
    "accepts the whole platform fee percent %s",
    async (value) => {
      vi.stubEnv("PLATFORM_FEE_PERCENT", value)
      const { serverEnv } = await import("./server")

      expect(serverEnv.escrow.platformFeePercent).toBe(value)
    }
  )

  it("says why a decimal platform fee is refused", async () => {
    vi.stubEnv("PLATFORM_FEE_PERCENT", "1.5")

    await expect(import("./env")).rejects.toThrow(
      /PLATFORM_FEE_PERCENT: Must be a whole percent from 0 to 99/
    )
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

describe("escrow settings", () => {
  const platform = Keypair.random()
  const resolver = Keypair.random()
  const admin = Keypair.random().publicKey()
  const arbiter = Keypair.random().publicKey()
  const ALL = {
    TRUSTLESS_WORK_API_KEY: "key-id.key-secret",
    PLATFORM_WALLET_SECRET_KEY: platform.secret(),
    SETTLEMENT_RESOLVER_SECRET_KEY: resolver.secret(),
    ESCROW_ADMIN_ADDRESS: admin,
    ARBITER_WALLET_ADDRESS: arbiter,
  }

  function stub(values: Record<string, string>) {
    for (const [name, value] of Object.entries(values)) vi.stubEnv(name, value)
  }

  async function failure(): Promise<string> {
    const error: unknown = await import("./env").then(
      () => "started",
      (cause: unknown) => cause
    )
    return String(error)
  }

  it("gives the four platform addresses when all are set", async () => {
    stub(ALL)
    const { serverEnv } = await import("./server")

    expect(serverEnv.escrow.platformAddresses).toEqual({
      platform: platform.publicKey(),
      settlementResolver: resolver.publicKey(),
      admin,
      arbiter,
    })
  })

  it.each([
    ["none", {}],
    ["empty", Object.fromEntries(Object.keys(ALL).map((name) => [name, ""]))],
    ["only the arbiter, as before", { ARBITER_WALLET_ADDRESS: arbiter }],
  ])("starts without them: %s", async (_, values) => {
    stub(values)
    const { serverEnv } = await import("./server")

    expect(serverEnv.escrow.platformAddresses).toBeNull()
  })

  it.each(Object.keys(ALL))(
    "names %s when only it is missing",
    async (name) => {
      stub({ ...ALL, [name]: "" })

      expect(await failure()).toMatch(
        new RegExp(`${name}: Required: the escrow settings go all together`)
      )
    }
  )

  it("names every missing one when only some are set", async () => {
    stub({ PLATFORM_WALLET_SECRET_KEY: platform.secret() })
    const message = await failure()

    for (const name of Object.keys(ALL).filter(
      (key) => key !== "PLATFORM_WALLET_SECRET_KEY"
    )) {
      expect(message).toContain(name)
    }
  })

  it.each([
    ["PLATFORM_WALLET_SECRET_KEY", platform.publicKey()],
    ["PLATFORM_WALLET_SECRET_KEY", "SABC"],
    // Wrong checksum: the last character always changes (it is part of the checksum).
    [
      "SETTLEMENT_RESOLVER_SECRET_KEY",
      resolver.secret().slice(0, -1) +
        (resolver.secret().endsWith("A") ? "B" : "A"),
    ],
    ["ESCROW_ADMIN_ADDRESS", resolver.secret()],
    // Right shape, wrong checksum.
    [
      "ESCROW_ADMIN_ADDRESS",
      admin.slice(0, -2) + (admin.endsWith("AA") ? "BB" : "AA"),
    ],
  ])("names %s when it is not valid", async (name, value) => {
    stub({ ...ALL, [name]: value })

    expect(await failure()).toContain(name)
  })

  it.each([
    [
      "SETTLEMENT_RESOLVER_SECRET_KEY",
      "PLATFORM_WALLET_SECRET_KEY",
      { SETTLEMENT_RESOLVER_SECRET_KEY: platform.secret() },
    ],
    [
      "ESCROW_ADMIN_ADDRESS",
      "PLATFORM_WALLET_SECRET_KEY",
      { ESCROW_ADMIN_ADDRESS: platform.publicKey() },
    ],
    [
      "ARBITER_WALLET_ADDRESS",
      "SETTLEMENT_RESOLVER_SECRET_KEY",
      { ARBITER_WALLET_ADDRESS: resolver.publicKey() },
    ],
    [
      "ARBITER_WALLET_ADDRESS",
      "ESCROW_ADMIN_ADDRESS",
      { ARBITER_WALLET_ADDRESS: admin },
    ],
  ])("names %s when it repeats %s", async (name, same, values) => {
    stub({ ...ALL, ...values })

    expect(await failure()).toContain(`${name}: Same wallet as ${same}`)
  })

  it("never shows a secret key", async () => {
    stub({ ...ALL, SETTLEMENT_RESOLVER_SECRET_KEY: platform.secret() })
    const message = await failure()

    expect(message).toContain("SETTLEMENT_RESOLVER_SECRET_KEY: Same wallet")
    expect(message).not.toContain(platform.secret())
    expect(message).not.toContain(platform.publicKey())
    expect(message).not.toMatch(/\bS[A-Z2-7]{55}\b/)
  })
})
