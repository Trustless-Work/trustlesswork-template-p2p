import { describe, expect, it } from "vitest"

import { hashBytes } from "./evidence"

describe("hashBytes (FR-009)", () => {
  it.each([
    ["", "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"],
    ["abc", "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"],
  ])("hashes %j like the published SHA-256 vectors", (text, hash) => {
    expect(hashBytes(new TextEncoder().encode(text))).toBe(hash)
  })

  it("hashes the bytes, not a copy of the whole buffer they sit in", () => {
    const buffer = new TextEncoder().encode("xxabcxx")

    expect(hashBytes(buffer.subarray(2, 5))).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
    )
  })
})
