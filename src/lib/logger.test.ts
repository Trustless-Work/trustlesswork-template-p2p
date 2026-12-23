import { afterEach, describe, expect, it, vi } from "vitest"

import { createLogger, describeError } from "./logger"

afterEach(() => {
  vi.restoreAllMocks()
})

describe("createLogger", () => {
  it("writes one JSON line whose context cannot be replaced", () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {})

    createLogger({ requestId: "real" }).info("order.created", {
      requestId: "forged",
      event: "forged",
      orderId: "0198",
      note: "planted",
    })

    expect(info).toHaveBeenCalledOnce()
    const line = String(info.mock.calls[0]?.[0])
    expect(line).not.toContain("\n")
    expect(JSON.parse(line)).toEqual({
      time: expect.any(String),
      level: "info",
      event: "order.created",
      requestId: "real",
      orderId: "0198",
      note: "[REDACTED]",
    })
  })
})

describe("describeError", () => {
  it("locates the error without its message", () => {
    const error = Object.assign(new Error("iban ES91\n    at planted"), {
      code: "P2002",
    })

    const fields = describeError(error)

    expect(fields).toMatchObject({ errorName: "Error", errorCode: "P2002" })
    expect(JSON.stringify(fields)).toContain("logger.test.ts")
    expect(JSON.stringify(fields)).not.toMatch(/ES91|planted/)
  })

  it("accepts a thrown value that is not an error", () => {
    expect(describeError("planted")).toEqual({ errorName: "string" })
  })
})
