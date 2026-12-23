import { describe, expect, it } from "vitest"

import { codeSchema, emailSchema } from "./email-sign-in.schema"

describe("codeSchema", () => {
  it.each(["abc123xyz", "abc-123-xyz", " abc 123 xyz "])(
    "reads %j as pasted from the email",
    (code) => {
      expect(codeSchema.parse({ code })).toEqual({ code: "abc123xyz" })
    }
  )

  it.each(["", "abc123", "abc123xyz0"])("rejects %j", (code) => {
    expect(codeSchema.safeParse({ code }).success).toBe(false)
  })
})

describe("emailSchema", () => {
  it("rejects what is not an address", () => {
    expect(emailSchema.safeParse({ email: "ana@" }).success).toBe(false)
  })
})
