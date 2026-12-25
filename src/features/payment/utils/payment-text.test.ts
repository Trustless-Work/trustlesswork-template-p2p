import { describe, expect, it } from "vitest"

import { HttpError } from "@/lib/http"

import {
  describePaymentError,
  describeSignError,
  endedText,
  isUnknownResult,
  sendProblemText,
} from "./payment-text"

const refused = (code: string, kind: "conflict" | "server" = "conflict") =>
  new HttpError("planted server text", { kind, status: 409, code })

describe("payment text", () => {
  it.each([
    "DEADLINE_PASSED",
    "ORDER_ON_HOLD",
    "ORDER_STATE_NOT_ALLOWED",
    "ESCROW_UNAVAILABLE",
    "ACTOR_NOT_ALLOWED",
    "TRANSACTION_IN_FLIGHT",
  ])("%s has its own words for both signatures, never the server's", (code) => {
    const notice = describePaymentError("MARK_PAID", refused(code))
    const release = describePaymentError("APPROVE_AND_RELEASE", refused(code))
    for (const text of [notice, release]) {
      expect(text.title).not.toBe("The server did not accept it")
      expect(`${text.title} ${text.description}`).not.toContain("planted")
      expect(text.description).toMatch(/Nothing|not need to sign/)
    }
  })

  it("names the deadline of each signature", () => {
    expect(
      describePaymentError("MARK_PAID", refused("DEADLINE_PASSED")).title
    ).toBe("The time to pay is over")
    expect(
      describePaymentError("APPROVE_AND_RELEASE", refused("DEADLINE_PASSED"))
        .title
    ).toBe("The time to confirm is over")
  })

  it("an unknown code and no answer still say that nothing was sent", () => {
    expect(
      describePaymentError("MARK_PAID", refused("NEW_CODE")).description
    ).toBe("Nothing was sent. Try again.")
    expect(describePaymentError("MARK_PAID", new Error("x")).title).toBe(
      "The server did not answer"
    )
  })

  it.each([
    [new HttpError("x", { kind: "network", status: null }), true],
    [new HttpError("x", { kind: "invalid_response", status: 200 }), true],
    [new HttpError("x", { kind: "server", status: 500 }), true],
    [refused("ESCROW_UNAVAILABLE", "server"), false],
    [refused("DEADLINE_PASSED"), false],
    [new Error("x"), true],
  ])("a lost answer may have been sent: %s → %s", (error, unknown) => {
    expect(isUnknownResult(error)).toBe(unknown)
  })

  it("tells a decline in the wallet from another wallet error", () => {
    expect(
      describeSignError(new Error("User rejected the request")).title
    ).toBe("You declined in your wallet")
    expect(describeSignError(new Error("boom")).title).toBe(
      "Your wallet did not sign it"
    )
  })

  it("an ended transaction moved nothing; a send problem keeps checking", () => {
    expect(endedText("EXPIRED", null).description).toContain("Nothing moved")
    expect(endedText("FAILED", "X1").description).toContain("Code: X1.")
    expect(sendProblemText("ESCROW_ALREADY_RELEASED").description).toContain(
      "keeps checking"
    )
    expect(sendProblemText("OTHER").description).toContain("Do not sign again")
  })
})
