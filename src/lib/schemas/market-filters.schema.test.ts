import { describe, expect, it } from "vitest"

import { marketFiltersSchema, readMarketFilters } from "./market-filters.schema"

describe("marketFiltersSchema", () => {
  it("accepts any combination", () => {
    const all = { currency: "EUR", method: "WISE", amount: "25.5" }
    expect(marketFiltersSchema.parse(all)).toEqual(all)
    expect(marketFiltersSchema.parse({})).toEqual({})
  })

  it.each([
    { currency: "XXX" },
    { method: "CASH" },
    { amount: "0" },
    { amount: "-1" },
    { amount: "1e3" },
  ])("refuses %j", (value) => {
    expect(marketFiltersSchema.safeParse(value).success).toBe(false)
  })
})

describe("readMarketFilters", () => {
  it("keeps the good ones and ignores the rest", () => {
    const params = new URLSearchParams("currency=EUR&method=CASH&amount=x")
    expect(readMarketFilters(params)).toEqual({ currency: "EUR" })
  })
})
