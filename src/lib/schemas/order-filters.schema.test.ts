import { describe, expect, it } from "vitest"

import { readOrderFilters } from "./order-filters.schema"

describe("readOrderFilters", () => {
  it("ignores what is not a filter", () => {
    const read = (query: string) => readOrderFilters(new URLSearchParams(query))

    expect(read("state=IN_CUSTODY&role=seller")).toEqual({
      state: "IN_CUSTODY",
      role: "seller",
    })
    expect(read("state=PAID&role=arbiter")).toEqual({
      state: undefined,
      role: undefined,
    })
  })
})
