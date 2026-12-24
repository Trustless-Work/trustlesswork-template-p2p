import { describe, expect, it } from "vitest"

import {
  EscrowServiceError,
  escrowErrorMessage,
  NOT_CONFIGURED,
  parseRetryAfter,
} from "./errors"

describe("EscrowServiceError.outcomeUnknown", () => {
  const send = (kind: EscrowServiceError["kind"], code?: string) =>
    new EscrowServiceError({ kind, operation: "sendTransaction", code })

  it.each([
    ["rate_limited", "TOO_MANY_REQUESTS"],
    ["rejected", "STELLAR_TX_FEE_BUMP_REJECTED"],
    ["rejected", "STELLAR_TX_BAD_AUTH"],
    ["rejected", "STELLAR_TX_INSUFFICIENT_BALANCE"],
    ["rejected", "AUTH_INVALID_CREDENTIAL"],
    ["unavailable", NOT_CONFIGURED],
  ] as const)(
    "research §2: a send that was not relayed (%s %s) is known",
    (kind, code) => {
      expect(send(kind, code).outcomeUnknown).toBe(false)
    }
  )

  it.each([
    ["rejected", "STELLAR_TX_BAD_SEQ"],
    ["rejected", "STELLAR_TX_TOO_LATE"],
    ["rejected", "STELLAR_TX_OPERATION_FAILED"],
    ["rejected", "SOMETHING_NEW"],
    ["unavailable", "STELLAR_TX_INTERNAL_ERROR"],
    ["unavailable", undefined],
    ["timeout", undefined],
    ["unexpected", undefined],
  ] as const)(
    "research §2: a send that may have landed (%s %s) is unknown",
    (kind, code) => {
      expect(send(kind, code).outcomeUnknown).toBe(true)
    }
  )

  it("is false for anything but a send", () => {
    expect(
      new EscrowServiceError({ kind: "timeout", operation: "buildFund" })
        .outcomeUnknown
    ).toBe(false)
  })
})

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
