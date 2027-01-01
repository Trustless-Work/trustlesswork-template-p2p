import { describe, expect, it } from "vitest"

import { DECLARATION_TEXT, DECLARATION_VERSION } from "./cancellation"
import { isDeclared, mayStillGiveCustody } from "./cancellation-rules"

describe("the declaration (FR-031)", () => {
  it("is the v1 text", () => {
    expect(DECLARATION_TEXT).toBe(
      "I have not sent any money to the seller for this order."
    )
    expect(DECLARATION_VERSION).toBe("v1")
  })

  it("counts only ticked, with the current version", () => {
    expect(isDeclared({ accepted: true, textVersion: "v1" })).toBe(true)
  })

  it.each([
    ["none", undefined],
    ["unticked", { accepted: false, textVersion: "v1" }],
    ["an older version", { accepted: true, textVersion: "v0" }],
    ["an unknown version", { accepted: true, textVersion: "V1" }],
    ["an empty version", { accepted: true, textVersion: "" }],
  ])("%s is no declaration (FR-002)", (_, declaration) => {
    expect(isDeclared(declaration)).toBe(false)
  })
})

describe("mayStillGiveCustody (FR-004, FR-008)", () => {
  it.each([
    ["not judged yet", null, true],
    ["passed, not moved yet", { result: "pass", reason: null }, true],
    ["not indexed yet", { result: "pending", reason: "NOT_INDEXED" }, true],
    ["unreadable now", { result: "pending", reason: "UNREADABLE" }, true],
    [
      "deposits cut by dust",
      { result: "pending", reason: "DEPOSITS_TRUNCATED" },
      true,
    ],
    [
      "a partial deposit",
      { result: "pending", reason: "BALANCE_SHORT" },
      false,
    ],
    [
      "the seller's deposits short",
      { result: "pending", reason: "SELLER_DEPOSITS_SHORT" },
      false,
    ],
    ["a failed check", { result: "failed", reason: "CONFIG_MISMATCH" }, false],
  ] as const)("%s → %s", (_, check, expected) => {
    expect(mayStillGiveCustody(check)).toBe(expected)
  })
})
