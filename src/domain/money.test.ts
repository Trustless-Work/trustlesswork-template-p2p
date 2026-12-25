import { describe, expect, it } from "vitest"

import { type DecimalAmount, isDecimalAmount } from "@/types"

import {
  calculateAssetAmount,
  fiatLimits,
  ASSET_DECIMALS,
  calculateFiatAmount,
  calculateSettlement,
  compareAmounts,
  FIAT_DECIMALS,
  formatAmount,
  parseAmount,
  subtractAmounts,
  sumAmounts,
} from "./money"

function amount(text: string): DecimalAmount {
  if (!isDecimalAmount(text)) throw new Error(`Bad test amount: ${text}`)
  return text
}

function units(text: string): bigint {
  const [whole = "", fraction = ""] = text.split(".")
  return BigInt(whole + fraction.padEnd(ASSET_DECIMALS, "0"))
}

describe("calculateSettlement (BR-02)", () => {
  it.each([
    // amount, protocol %, platform %, protocol fee, platform fee, net
    ["100", "0.3", "1", "0.3000000", "1.0000000", "98.7000000"],
    ["100", "0.30", "0", "0.3000000", "0.0000000", "99.7000000"],
    ["0.0000001", "0.3", "1", "0.0000000", "0.0000000", "0.0000001"],
    // Each fee is rounded down on its own: 0.00000099… and 0.00000333…
    ["0.0003333", "0.3", "1", "0.0000009", "0.0000033", "0.0003291"],
    // Beyond the exact range of a JavaScript number
    [
      "9999999999999.9999999",
      "0.3",
      "1.25",
      "29999999999.9999999",
      "124999999999.9999999",
      "9845000000000.0000001",
    ],
    ["100", "0", "100", "0.0000000", "100.0000000", "0.0000000"],
  ])(
    "%s with %s %% and %s %%",
    (
      gross,
      protocolFeePercent,
      platformFeePercent,
      protocol,
      platform,
      net
    ) => {
      expect(
        calculateSettlement(amount(gross), {
          protocolFeePercent,
          platformFeePercent,
        })
      ).toEqual({ protocolFee: protocol, platformFee: platform, net })
      expect(units(protocol) + units(platform) + units(net)).toBe(units(gross))
    }
  )

  it.each([
    ["0.305", "1"],
    ["-1", "1"],
    ["", "1"],
    ["1e1", "1"],
    ["0.3", "99.71"],
  ])("refuses fees of %j and %j", (protocolFeePercent, platformFeePercent) => {
    expect(() =>
      calculateSettlement(amount("100"), {
        protocolFeePercent,
        platformFeePercent,
      })
    ).toThrow(RangeError)
  })
})

describe("calculateFiatAmount", () => {
  it.each([
    ["50", "0.92", "46.00"],
    // Floats give 1.00 here
    ["1", "1.005", "1.01"],
    ["1", "1.004999", "1.00"],
    ["0.0000001", "0.000001", "0.00"],
    ["1234567.1234567", "4150.123456", "5123605977.06"],
  ])("%s at %s is %s", (asset, price, fiat) => {
    expect(calculateFiatAmount(amount(asset), amount(price))).toBe(fiat)
  })

  it("refuses a result that cannot be stored", () => {
    const largest = amount("9999999999999")

    expect(() => calculateFiatAmount(largest, largest)).toThrow(RangeError)
  })

  it("refuses a value that skipped validation", () => {
    expect(() =>
      calculateFiatAmount("1e-7" as DecimalAmount, amount("1"))
    ).toThrow(RangeError)
  })
})

describe("parseAmount", () => {
  it.each(["0", "100", "98.70", "0.0000001"])("reads %s", (text) => {
    expect(parseAmount(` ${text} `, ASSET_DECIMALS)).toBe(text)
  })

  it.each([
    "",
    "abc",
    "-1",
    "+1",
    "1e3",
    "1,5",
    "1,000.00",
    ".5",
    "1.",
    "01",
    "1 000",
    "Infinity",
    "0.00000001",
    "10000000000000",
  ])("refuses %j", (text) => {
    expect(parseAmount(text, ASSET_DECIMALS)).toBeNull()
  })

  it("applies the decimals of the currency", () => {
    expect(parseAmount("1.25", FIAT_DECIMALS)).toBe("1.25")
    expect(parseAmount("1.255", FIAT_DECIMALS)).toBeNull()
  })
})

describe("formatAmount", () => {
  it.each([
    ["98.7000000", "98.70"],
    ["100", "100.00"],
    ["0.0000001", "0.0000001"],
    ["1.2500000", "1.25"],
    ["0.1230000", "0.123"],
    ["1234567.5", "1234567.50"],
  ])("shows %s as %s", (value, text) => {
    expect(formatAmount(amount(value))).toBe(text)
  })
})

describe("compareAmounts", () => {
  it.each([
    ["10", "9.9999999", 1],
    ["9", "10", -1],
    ["1.5", "1.5000000", 0],
    // As floats, these two are the same number.
    ["9999999999999.0000001", "9999999999999.0000002", -1],
  ])("compares %s with %s", (a, b, result) => {
    expect(compareAmounts(amount(a), amount(b))).toBe(result)
  })
})

describe("fiat to asset", () => {
  const value = (text: string) => text as DecimalAmount

  it("rounds down, and gives back the same fiat", () => {
    const bought = calculateAssetAmount(value("10"), value("0.92"))

    expect(bought).toBe("10.8695652")
    expect(calculateFiatAmount(bought, value("0.92"))).toBe("10.00")
  })

  it("keeps the limits inside the offer", () => {
    const [min, max, price] = [value("10"), value("50.01"), value("0.3333")]
    const limits = fiatLimits(min, max, price)

    expect(limits).toEqual({ min: "3.34", max: "16.66" })
    expect(
      compareAmounts(calculateAssetAmount(limits.min, price), min)
    ).toBeGreaterThanOrEqual(0)
    expect(
      compareAmounts(calculateAssetAmount(limits.max, price), max)
    ).toBeLessThanOrEqual(0)
  })

  it("keeps exact limits", () => {
    expect(fiatLimits(value("10"), value("50"), value("0.92"))).toEqual({
      min: "9.20",
      max: "46.00",
    })
  })
})

describe("subtractAmounts", () => {
  it("subtracts exactly, and refuses to go below zero", () => {
    expect(subtractAmounts(amount("1.05"), amount("1.0000001"))).toBe(
      "0.0499999"
    )
    expect(subtractAmounts(amount("1"), amount("1"))).toBe("0.0000000")
    expect(subtractAmounts(amount("1"), amount("1.0000001"))).toBeNull()
  })
})

describe("sumAmounts", () => {
  it("adds exactly, where floats would not", () => {
    expect(sumAmounts([amount("0.1"), amount("0.2")])).toBe("0.3000000")
    expect(
      sumAmounts([amount("1.2345678"), amount("0.0000001"), amount("10")])
    ).toBe("11.2345679")
    expect(sumAmounts([])).toBe("0.0000000")
  })
})
