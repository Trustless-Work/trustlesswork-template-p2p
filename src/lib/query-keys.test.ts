import { describe, expect, it } from "vitest"

import { orderStateOf } from "./query-keys"

describe("orderStateOf", () => {
  it("reads the state of an order", () => {
    expect(orderStateOf({ id: "o1", state: "IN_CUSTODY" })).toBe("IN_CUSTODY")
  })

  it.each([undefined, null, "IN_CUSTODY", {}, { state: 3 }])(
    "has no state for %j",
    (value) => {
      expect(orderStateOf(value)).toBeUndefined()
    }
  )
})
