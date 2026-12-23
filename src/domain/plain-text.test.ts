import { describe, expect, it } from "vitest"

import { findTextProblem, toPlainText } from "./plain-text"

const LIMITS = { min: 2, max: 5 }

describe("plain text", () => {
  it("is one line without extra spaces", () => {
    expect(toPlainText("  Ana \n\t Sol ")).toBe("Ana Sol")
  })

  it("has the same form however the accents were typed", () => {
    expect(toPlainText("Jose\u0301")).toBe("José")
  })

  it("counts characters, not the units of JavaScript", () => {
    expect(findTextProblem("🦊🦊🦊🦊🦊", LIMITS)).toBeNull()
    expect(findTextProblem("🦊", LIMITS)).toMatch(/2 to 5/)
    expect(findTextProblem("abcdef", LIMITS)).toMatch(/2 to 5/)
  })

  it.each([
    "\u202Eabc",
    "a\u200Bb",
    "ab\u0007",
    "\u3164\u3164",
    "\u2800\u2800",
  ])("rejects invisible characters: %j", (text) => {
    expect(findTextProblem(text, LIMITS)).toMatch(/invisible/)
  })
})
