import { describe, expect, it } from "vitest"

import { cancelOrderSchema } from "./cancel-order.schema"

describe("cancelOrderSchema (contract §1)", () => {
  it.each([
    ["the seller's empty body", {}],
    [
      "the buyer's declaration",
      { declaration: { accepted: true, textVersion: "v1" } },
    ],
    // Judged later, as no declaration: a well-formed body.
    [
      "an unticked box",
      { declaration: { accepted: false, textVersion: "v1" } },
    ],
  ])("accepts %s", (_, body) => {
    expect(cancelOrderSchema.safeParse(body)).toMatchObject({
      success: true,
      data: body,
    })
  })

  it.each([
    ["no body", undefined],
    ["another field", { reason: "changed my mind" }],
    ["a declaration under another name", { declared: true }],
    [
      "another field in the declaration",
      { declaration: { accepted: true, textVersion: "v1", at: "now" } },
    ],
    [
      "a text instead of true",
      { declaration: { accepted: "true", textVersion: "v1" } },
    ],
    ["no version", { declaration: { accepted: true } }],
    [
      "a long version",
      { declaration: { accepted: true, textVersion: "v".repeat(17) } },
    ],
    ["a declaration that is not an object", { declaration: true }],
  ])("refuses %s", (_, body) => {
    expect(cancelOrderSchema.safeParse(body).success).toBe(false)
  })
})
