import { describe, expect, it } from "vitest"

import { HttpError } from "@/lib/http"

import {
  describeEvidenceError,
  isUnknownResult,
  sizeText,
  UNKNOWN_RESULT,
} from "./evidence-text"

/** Every code of `specs/009-evidence/contracts/evidence-api.md`, POST and GET. */
const CONTRACT = [
  [404, "ORDER_NOT_FOUND"],
  [400, "VALIDATION_FAILED"],
  [403, "EVIDENCE_NOT_ALLOWED"],
  [409, "ORDER_STATE_NOT_ALLOWED"],
  [409, "EVIDENCE_LIMIT_REACHED"],
  [409, "TEXT_LIMIT_REACHED"],
  [415, "UNSUPPORTED_BODY"],
  [413, "FILE_TOO_LARGE"],
  [400, "UPLOAD_INTERRUPTED"],
  [400, "FILE_MISSING"],
  [422, "FILE_EMPTY"],
  [415, "FILE_TYPE_NOT_ALLOWED"],
  [415, "FILE_TYPE_MISMATCH"],
  [422, "FILE_INCOMPLETE"],
  [503, "STORAGE_UNAVAILABLE"],
] as const

const errorOf = (status: number, code?: string) =>
  new HttpError("planted", {
    kind: status >= 500 ? "server" : "client",
    status,
    code,
  })

describe("describeEvidenceError", () => {
  it.each(CONTRACT)("has its own words for %i %s", (status, code) => {
    const text = describeEvidenceError(errorOf(status, code))

    expect(text).not.toBe(UNKNOWN_RESULT)
    expect(text.title).not.toMatch(/did not accept it$/)
    expect(JSON.stringify(text)).not.toContain("planted")
  })

  it.each([
    [
      "a lost connection",
      new HttpError("x", { kind: "network", status: null }),
      true,
    ],
    ["an unexpected server error", errorOf(500, "INTERNAL_ERROR"), true],
    ["storage down", errorOf(503, "STORAGE_UNAVAILABLE"), false],
    ["a refusal", errorOf(409, "ORDER_STATE_NOT_ALLOWED"), false],
  ])("treats %s as unknown: %s", (_, error, unknown) => {
    expect(isUnknownResult(error)).toBe(unknown)
  })
})

describe("sizeText", () => {
  it.each([
    [512, "512 B"],
    [2048, "2 KB"],
    [4 * 1024 * 1024, "4 MB"],
    [1.5 * 1024 * 1024, "1.5 MB"],
  ])("%i bytes is %s", (bytes, text) => {
    expect(sizeText(bytes)).toBe(text)
  })
})
