import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

beforeEach(() => {
  vi.resetModules()
})

afterEach(() => {
  vi.unstubAllEnvs()
})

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
    vi.stubEnv("TRUSTLESS_WORK_API_KEY", "key-id.key-secret")
    const { serverEnv } = await import("../server")

    expect(serverEnv.trustlessWork.apiKey).toBe("key-id.key-secret")
  })

  it.each([
    ["TRUSTLESS_WORK_API_URL", "beta.api.trustlesswork.com"],
    ["TRUSTLESS_WORK_API_URL", "http://beta.api.trustlesswork.com"],
    ["TRUSTLESS_WORK_API_KEY", "no-dot"],
    ["TRUSTLESS_WORK_API_KEY", "a.b.c"],
  ])("names %s when it is %j", async (name, value) => {
    vi.stubEnv(name, value)

    await expect(import("../env")).rejects.toThrow(name)
  })

  it("never shows the value of an invalid key", async () => {
    vi.stubEnv("TRUSTLESS_WORK_API_KEY", "leaked secret")

    const error: unknown = await import("../env").catch((cause) => cause)

    expect(String(error)).toContain("TRUSTLESS_WORK_API_KEY")
    expect(String(error)).not.toContain("leaked secret")
  })
})
