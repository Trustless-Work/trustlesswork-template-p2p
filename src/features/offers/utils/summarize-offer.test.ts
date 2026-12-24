import { describe, expect, it } from "vitest"

import { summarizeOffer } from "./summarize-offer"

const FEES = { protocolFeePercent: "0.3", platformFeePercent: "1" }
const FIGURES = {
  price: "0.92",
  minAmount: "10",
  maxAmount: "50",
  totalAmount: "100",
}

describe("summarizeOffer", () => {
  it("gives the fiat of each limit, and both fees of the biggest order", () => {
    expect(summarizeOffer(FIGURES, FEES)).toEqual({
      minFiat: "9.20",
      maxFiat: "46.00",
      totalFiat: "92.00",
      example: {
        amount: "50",
        protocolFee: "0.1500000",
        platformFee: "0.5000000",
        net: "49.3500000",
      },
    })
  })

  it("gives nothing for what is missing, wrong or too big", () => {
    const summary = summarizeOffer(
      {
        price: "9999999999999",
        minAmount: "",
        maxAmount: "abc",
        totalAmount: "9999999999999",
      },
      FEES
    )
    expect(summary).toEqual({
      minFiat: null,
      maxFiat: null,
      totalFiat: null,
      example: null,
    })
  })
})
