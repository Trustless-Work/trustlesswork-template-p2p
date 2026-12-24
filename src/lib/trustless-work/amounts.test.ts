import { describe, expect, it } from "vitest"

import type { DecimalAmount } from "@/types"

import { fromApiNumber, toApiNumber } from "./amounts"

const amount = (value: string) => value as DecimalAmount

describe("toApiNumber", () => {
  it.each([
    ["0", 0],
    ["1", 1],
    ["250.5", 250.5],
    ["1.0000001", 1.0000001],
    ["99999999.9999999", 99999999.9999999],
  ])("TW-API-6: sends %s as %d", (value, expected) => {
    expect(toApiNumber(amount(value))).toBe(expected)
  })

  it.each(["100000000", "123456789.1", "1.12345678", "-1", "1e3", "", "NaN"])(
    "refuses %j",
    (value) => {
      expect(() => toApiNumber(amount(value))).toThrow(RangeError)
    }
  )
})

describe("fromApiNumber", () => {
  it.each([
    [0, "0.0000000"],
    [1, "1.0000000"],
    [1.0000001, "1.0000001"],
    [0.1 + 0.2, "0.3000000"],
    [99999999.9999999, "99999999.9999999"],
  ])("TW-API-6: reads %d as %s", (value, expected) => {
    expect(fromApiNumber(value)).toBe(expected)
  })

  it.each([100_000_000, 1e21, -1, Number.NaN, Number.POSITIVE_INFINITY])(
    "refuses %d",
    (value) => {
      expect(() => fromApiNumber(value)).toThrow(RangeError)
    }
  )

  it("round-trips every 7-decimal amount it accepts", () => {
    for (const value of ["0.0000001", "12345678.1234567", "42.4200000"]) {
      expect(fromApiNumber(toApiNumber(amount(value)))).toBe(
        Number(value).toFixed(7)
      )
    }
  })
})
