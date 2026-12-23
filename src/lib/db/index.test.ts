import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

beforeEach(() => {
  vi.resetModules()
})

afterEach(() => {
  vi.doUnmock("server-only")
})

describe("db", () => {
  it("is the same client after a code reload", async () => {
    const { db: first } = await import("./index")
    vi.resetModules()
    const { db: second } = await import("./index")

    expect(second).toBe(first)
  })

  it("cannot be loaded where server-only code is rejected", async () => {
    vi.doMock("server-only", () => {
      throw new Error("client bundle")
    })

    await expect(import("./index")).rejects.toThrow()
  })
})
