import { describe, expect, it } from "vitest"

import {
  EscrowServiceError,
  escrowErrorMessage,
  parseRetryAfter,
} from "./errors"

describe("parseRetryAfter", () => {
  const now = Date.parse("2026-12-24T10:00:00Z")

  it.each([
    [null, null],
    ["5", 5],
    [" 0 ", 0],
    ["Thu, 24 Dec 2026 10:00:30 GMT", 30],
    ["Thu, 24 Dec 2026 09:59:00 GMT", 0],
    ["soon", null],
    ["-3", null],
  ])("reads %j as %j", (value, expected) => {
    expect(parseRetryAfter(value, now)).toBe(expected)
  })
})

describe("escrowErrorMessage", () => {
  it("TW-API-5: chooses the message by code", () => {
    const error = new EscrowServiceError({
      kind: "rejected",
      operation: "buildDeploy",
      code: "ESCROW_RECEIVER_TRUSTLINE_MISSING",
    })

    expect(escrowErrorMessage(error)).toMatch(/buyer's wallet/)
  })

  it("falls back to the kind for an unknown code", () => {
    const error = new EscrowServiceError({
      kind: "rejected",
      operation: "buildDeploy",
      code: "SOMETHING_NEW",
    })

    expect(escrowErrorMessage(error)).toBe(
      "The escrow service refused this action."
    )
  })

  it("never repeats upstream text", () => {
    const error = new EscrowServiceError({
      kind: "unexpected",
      operation: "readEscrow",
    })

    expect(error.message).toBe("Trustless Work readEscrow failed: unexpected")
  })
})
