import { describe, expect, it } from "vitest"

import { offerToAccept } from "../testing/orders"
import { limitsOf, planOrder } from "./plan-order"

const FEES = { protocolFeePercent: "0.3", platformFeePercent: "1" }
const offer = offerToAccept()
const plan = (unit: "asset" | "fiat", text: string) =>
  planOrder(offer, { unit, text }, FEES)

describe("planOrder", () => {
  it("gives both amounts, both fees and the net, from either side", () => {
    const expected = {
      plan: {
        assetAmount: "25",
        fiatAmount: "23.00",
        protocolFee: "0.0750000",
        platformFee: "0.2500000",
        net: "24.6750000",
      },
    }
    expect(plan("asset", "25")).toEqual(expected)
    expect(plan("fiat", "23")).toEqual({
      plan: { ...expected.plan, assetAmount: "25.0000000" },
    })
  })

  it("stops at what is left of the offer, not at its maximum", () => {
    expect(limitsOf(offer, "asset")).toEqual({ min: "10", max: "40" })
    expect(limitsOf(offer, "fiat")).toEqual({ min: "9.20", max: "36.80" })
    expect(plan("asset", "40")).toHaveProperty("plan")
    expect(plan("asset", "40.0000001")).toEqual({
      problem: "Enter between 10.00 USDC and 40.00 USDC",
    })
    expect(plan("asset", "9.9999999")).toHaveProperty("problem")
    expect(plan("fiat", "36.81")).toEqual({
      problem: "Enter between 9.20 EUR and 36.80 EUR",
    })
  })

  it.each([
    ["asset", ""],
    ["asset", "25,5"],
    ["asset", "10.12345678"],
    ["fiat", "10.123"],
  ] as const)("refuses %s %j", (unit, text) => {
    expect(plan(unit, text)).toHaveProperty("problem")
  })
})
