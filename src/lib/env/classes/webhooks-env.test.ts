import { randomBytes } from "node:crypto"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

beforeEach(() => {
  vi.resetModules()
})

afterEach(() => {
  vi.unstubAllEnvs()
})

const secretOf = (bytes: number) =>
  `whsec_${randomBytes(bytes).toString("base64")}`

async function failure(): Promise<string> {
  const error: unknown = await import("../env").then(
    () => "no error",
    (cause: unknown) => cause
  )
  return String(error)
}

describe("serverEnv.webhooks", () => {
  it("has no secret when nothing is set", async () => {
    vi.stubEnv("TRUSTLESS_WORK_WEBHOOK_SECRET", "")
    const { serverEnv } = await import("../server")

    expect(serverEnv.webhooks.secret).toBeUndefined()
  })

  it.each([24, 32, 64])("accepts a secret of %i bytes", async (bytes) => {
    const secret = secretOf(bytes)
    vi.stubEnv("TRUSTLESS_WORK_WEBHOOK_SECRET", secret)
    const { serverEnv } = await import("../server")

    expect(serverEnv.webhooks.secret).toBe(secret)
  })

  it.each([
    ["without the prefix", randomBytes(24).toString("base64")],
    ["of 23 bytes", secretOf(23)],
    ["of 65 bytes", secretOf(65)],
    ["that is not base64", "whsec_not*base64*at*all*here*xx"],
    ["with a cut padding", secretOf(24).slice(0, -1)],
  ])("names the variable for a secret %s", async (_case, secret) => {
    vi.stubEnv("TRUSTLESS_WORK_WEBHOOK_SECRET", secret)

    const message = await failure()

    expect(message).toContain("TRUSTLESS_WORK_WEBHOOK_SECRET")
    expect(message).not.toContain(secret)
  })
})

describe("serverEnv.cron", () => {
  it("has no secret when nothing is set", async () => {
    vi.stubEnv("CRON_SECRET", "")
    const { serverEnv } = await import("../server")

    expect(serverEnv.cron.secret).toBeUndefined()
  })

  it("exposes a secret of 32 characters or more", async () => {
    const secret = randomBytes(32).toString("hex")
    vi.stubEnv("CRON_SECRET", secret)
    const { serverEnv } = await import("../server")

    expect(serverEnv.cron.secret).toBe(secret)
  })

  it("names the variable for a short secret, without showing it", async () => {
    vi.stubEnv("CRON_SECRET", "short-cron-secret")

    const message = await failure()

    expect(message).toContain("CRON_SECRET")
    expect(message).not.toContain("short-cron-secret")
  })
})
