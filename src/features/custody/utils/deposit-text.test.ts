import { describe, expect, it } from "vitest"

import { DEPOSIT_CHECK_REASONS } from "@/domain/deposit-verification"
import { HttpError } from "@/lib/http"

import {
  checkText,
  describeDepositError,
  excessText,
  isUnknownResult,
} from "./deposit-text"

/** Every code of `specs/008-custody/contracts/custody-api.md` for the deposit and submit routes. */
const CONTRACT = [
  "TRANSITION_NOT_ALLOWED",
  "DEADLINE_PASSED",
  "SETTLEMENT_PENDING",
  "ACTOR_NOT_ALLOWED",
  "TRANSACTION_IN_FLIGHT",
  "ESCROW_UNAVAILABLE",
  "WALLET_NOT_READY",
  "DEPOSIT_SENT",
  "DEPOSIT_STEP_CHANGED",
  "ESCROW_ROLES_INVALID",
  "ESCROW_CONFIG_REJECTED",
  "BUYER_TRUSTLINE_MISSING",
  "STELLAR_UNAVAILABLE",
  "XDR_MISMATCH",
  "TRANSACTION_EXPIRED",
  "ALREADY_SUBMITTED",
  "ORDER_NOT_FOUND",
]

const refusal = (code: string) =>
  new HttpError("planted", { kind: "conflict", status: 409, code })

describe("describeDepositError", () => {
  it.each(CONTRACT)("%s has its own words, never the server's", (code) => {
    const text = describeDepositError(refusal(code))

    expect(text.title).not.toBe("The server did not accept it")
    expect(JSON.stringify(text)).not.toContain("planted")
  })

  it.each([
    [
      "a lost connection",
      new HttpError("x", { kind: "network", status: null }),
      true,
    ],
    [
      "a server error",
      new HttpError("x", { kind: "server", status: 500 }),
      true,
    ],
    [
      "Trustless Work down",
      new HttpError("x", {
        kind: "server",
        status: 503,
        code: "ESCROW_UNAVAILABLE",
      }),
      false,
    ],
    ["a refusal", refusal("XDR_MISMATCH"), false],
  ])("%s has an unknown result: %s", (_, error, unknown) => {
    expect(isUnknownResult(error)).toBe(unknown)
  })
})

describe("checkText", () => {
  const failed = [
    "CONTRACT_MISMATCH",
    "ANOMALIES",
    "WRONG_TYPE",
    "ENGAGEMENT_MISMATCH",
    "CONFIG_MISMATCH",
    "DISPUTED_OR_RELEASED",
  ] as const

  it.each(failed)(
    "failed %s tells the seller not to deposit again",
    (reason) => {
      const { description } = checkText("failed", reason)
      expect(description).toContain("Do not deposit again")
      expect(description).not.toContain("The escrow does not match this order")
    }
  )

  it.each(
    DEPOSIT_CHECK_REASONS.filter(
      (r) => !(failed as readonly string[]).includes(r)
    )
  )("pending %s has its reason and asks for nothing", (reason) => {
    const { description } = checkText("pending", reason)
    expect(description).toContain("Nothing to do")
    expect(description).not.toMatch(/deposit again/i)
    expect(description).not.toContain("The check goes on. This")
  })
})

describe("excessText (OD-B17)", () => {
  it("uses the percentages it is given", () => {
    expect(
      excessText({
        assetCode: "USDC",
        protocolFeePercent: "0.7",
        platformFeePercent: "2.5",
      })
    ).toContain(
      "minus the 0.7 % Trustless Work fee and the 2.5 % platform fee on that extra amount"
    )
  })

  it("FR-020: tells both limits, the minimum and the 7 days (OD-B22, OD-B23)", () => {
    const text = excessText({
      assetCode: "USDC",
      protocolFeePercent: "0.3",
      platformFeePercent: "1",
    })
    expect(text).toContain("at least 0.01 USDC")
    expect(text).toContain(
      "within 7 days after the order is completed or cancelled"
    )
  })
})
