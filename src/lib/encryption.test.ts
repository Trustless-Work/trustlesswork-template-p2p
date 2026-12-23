import { afterEach, describe, expect, it, vi } from "vitest"

import { decrypt, DecryptionError, encrypt } from "./encryption"
import { serverEnv } from "./env/server"

const CONTEXT = {
  table: "PaymentAccount",
  field: "detailsCiphertext",
  ownerId: "user-1",
}
const TEXT = "IBAN ES91 2100 — señal 🏦"

afterEach(() => {
  vi.restoreAllMocks()
})

describe("encryption", () => {
  it.each([TEXT, ""])("returns the original text %j", (text) => {
    expect(decrypt(encrypt(text, CONTEXT), CONTEXT)).toBe(text)
  })

  it("never gives the same result twice, nor shows the text", () => {
    const value = encrypt(TEXT, CONTEXT)

    expect(value).toMatch(/^v1\.[\w-]{16}\.[\w-]{22}\.[\w-]+$/)
    expect(encrypt(TEXT, CONTEXT)).not.toBe(value)
  })

  it.each([
    ["table", { ...CONTEXT, table: "Order" }],
    ["field", { ...CONTEXT, field: "label" }],
    ["owner", { ...CONTEXT, ownerId: "user-2" }],
    [
      "split",
      { ...CONTEXT, table: "Payment", field: "AccountdetailsCiphertext" },
    ],
  ])("fails with another %s", (_name, context) => {
    const value = encrypt(TEXT, CONTEXT)

    expect(() => decrypt(value, context)).toThrow(DecryptionError)
  })

  it("fails with another key", () => {
    const value = encrypt(TEXT, CONTEXT)
    vi.spyOn(serverEnv.encryption, "dataKey", "get").mockReturnValue(
      Buffer.alloc(32, 2)
    )

    expect(() => decrypt(value, CONTEXT)).toThrow(DecryptionError)
  })

  it.each([
    ["iv", 1],
    ["tag", 2],
    ["ciphertext", 3],
  ])("fails when the %s changes", (_name, index) => {
    const parts = encrypt(TEXT, CONTEXT).split(".")
    const bytes = Buffer.from(parts[index] ?? "", "base64url")
    bytes[0] = (bytes[0] ?? 0) ^ 1
    parts[index] = bytes.toString("base64url")

    expect(() => decrypt(parts.join("."), CONTEXT)).toThrow(DecryptionError)
  })

  it("fails when the tag is shortened", () => {
    const parts = encrypt(TEXT, CONTEXT).split(".")
    parts[2] = Buffer.from(parts[2] ?? "", "base64url")
      .subarray(0, 4)
      .toString("base64url")

    expect(() => decrypt(parts.join("."), CONTEXT)).toThrow(DecryptionError)
  })

  it.each(["", "plain text", "v2.a.b.c", "v1.a.b", "v1.a.b.c.d"])(
    "rejects the malformed value %j",
    (value) => {
      expect(() => decrypt(value, CONTEXT)).toThrow(DecryptionError)
    }
  )
})
