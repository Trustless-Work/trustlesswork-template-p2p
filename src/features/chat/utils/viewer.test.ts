import { describe, expect, it } from "vitest"

import { viewerOf } from "./viewer"

describe("viewerOf", () => {
  it("reads the role and the state of the order room's order", () => {
    expect(
      viewerOf({ role: "arbiter", state: "IN_DISPUTE", id: "o1" })
    ).toEqual({
      role: "arbiter",
      state: "IN_DISPUTE",
    })
  })

  it.each([undefined, null, "order", { role: "admin", state: "PAID" }])(
    "knows nothing from %o",
    (order) => {
      expect(viewerOf(order)).toEqual({ role: undefined, state: undefined })
    }
  )
})
