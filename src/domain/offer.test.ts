import { describe, expect, it } from "vitest"

import type { DecimalAmount } from "@/types"

import {
  checkOffer,
  findTakeProblem,
  type OfferInput,
  type OfferToTake,
  type OrderRequest,
  situationOf,
} from "./offer"

const SALE: OfferInput = {
  direction: "SELL",
  fiatCurrency: "EUR",
  price: "0.92",
  minAmount: "10",
  maxAmount: "50",
  totalAmount: "100",
  paymentWindowMinutes: 30,
  paymentMethods: [{ methodCode: "SEPA", paymentAccountId: "account" }],
}
const PURCHASE: OfferInput = {
  ...SALE,
  direction: "BUY",
  paymentMethods: [{ methodCode: "SEPA", paymentAccountId: null }],
}

function problemsOf(changes: Partial<OfferInput>, base = SALE) {
  const result = checkOffer({ ...base, ...changes })
  return "problems" in result ? result.problems.map(({ field }) => field) : []
}

describe("checkOffer", () => {
  it("accepts an offer of each kind (OD-B10)", () => {
    expect(checkOffer(SALE)).toEqual({ conditions: SALE })
    expect(checkOffer(PURCHASE)).toEqual({ conditions: PURCHASE })
  })

  it("cleans what people type", () => {
    expect(checkOffer({ ...SALE, price: " 0.92 " })).toEqual({
      conditions: SALE,
    })
  })

  it.each(["", "0", "0.000000", "-1", "1,5", "abc", "0.1234567"])(
    "refuses the price %j",
    (price) => {
      expect(problemsOf({ price })).toEqual(["price"])
    }
  )

  it.each(["", "0", "-5", "1.00000001"])("refuses the amount %j", (amount) => {
    expect(problemsOf({ minAmount: amount })).toEqual(["minAmount"])
    expect(problemsOf({ maxAmount: amount })).toEqual(["maxAmount"])
    expect(problemsOf({ totalAmount: amount })).toEqual(["totalAmount"])
  })

  it("accepts the smallest price and equal amounts", () => {
    const same = { minAmount: "7", maxAmount: "7", totalAmount: "7" }
    expect(problemsOf(same)).toEqual([])
    expect(
      problemsOf({
        price: "0.000001",
        minAmount: "10000",
        maxAmount: "10000",
        totalAmount: "10000",
      })
    ).toEqual([])
  })

  it("needs min ≤ max ≤ total (OD-B08)", () => {
    expect(problemsOf({ minAmount: "50.0000001" })).toEqual(["maxAmount"])
    expect(problemsOf({ maxAmount: "100.0000001" })).toEqual(["totalAmount"])
    // As text, "9" is after "10".
    expect(problemsOf({ minAmount: "9", maxAmount: "10" })).toEqual([])
  })

  it("needs a minimum worth at least 0.01", () => {
    const cheap = { price: "0.01", maxAmount: "5" }
    expect(problemsOf({ ...cheap, minAmount: "0.4999999" })).toEqual([
      "minAmount",
    ])
    expect(problemsOf({ ...cheap, minAmount: "0.5" })).toEqual([])
  })

  it("refuses a total that cannot be stored", () => {
    expect(
      problemsOf({ price: "9999999999999", totalAmount: "9999999999999" })
    ).toEqual(["totalAmount"])
  })

  it.each([15, 30, 60])("accepts a window of %i minutes (OD-B02)", (value) => {
    expect(problemsOf({ paymentWindowMinutes: value })).toEqual([])
  })

  it.each([0, 14, 45, 61, 30.5, Number.NaN])(
    "BR-08: refuses a window of %d minutes",
    (value) => {
      expect(problemsOf({ paymentWindowMinutes: value })).toEqual([
        "paymentWindowMinutes",
      ])
    }
  )

  it("accepts only methods of the currency, each one once", () => {
    const methods = (...codes: string[]) => ({
      paymentMethods: codes.map((methodCode) => ({
        methodCode,
        paymentAccountId: "account",
      })),
    })
    expect(problemsOf(methods("SEPA", "WISE"))).toEqual([])
    expect(problemsOf(methods())).toEqual(["paymentMethods"])
    expect(problemsOf(methods("PIX"))).toEqual(["paymentMethods"])
    expect(problemsOf(methods("CASH"))).toEqual(["paymentMethods"])
    expect(problemsOf(methods("SEPA", "SEPA"))).toEqual(["paymentMethods"])
  })

  it("asks a seller for an account in every method, and a buyer for none", () => {
    const [sale, purchase] = [SALE.paymentMethods, PURCHASE.paymentMethods]
    expect(problemsOf({ paymentMethods: purchase })).toEqual(["paymentMethods"])
    expect(
      problemsOf({
        paymentMethods: [
          ...sale,
          { methodCode: "WISE", paymentAccountId: null },
        ],
      })
    ).toEqual(["paymentMethods"])
    expect(problemsOf({ paymentMethods: sale }, PURCHASE)).toEqual([
      "paymentMethods",
    ])
  })

  it("names everything that is wrong at once", () => {
    expect(
      problemsOf({ fiatCurrency: "XXX", price: "", totalAmount: "" })
    ).toEqual(["fiatCurrency", "price", "totalAmount", "paymentMethods"])
  })
})

const amount = (value: string) => value as DecimalAmount
const OFFER: OfferToTake = {
  authorId: "author",
  status: "ACTIVE",
  minAmount: amount("10"),
  maxAmount: amount("50"),
  availableAmount: amount("40"),
}

describe("situationOf", () => {
  it.each([
    ["ACTIVE", "10", "ACTIVE"],
    ["ACTIVE", "9.9999999", "SOLD_OUT"],
    ["ACTIVE", "0", "SOLD_OUT"],
    ["WITHDRAWN", "40", "WITHDRAWN"],
    ["WITHDRAWN", "0", "WITHDRAWN"],
  ] as const)("%s with %s available is %s", (status, available, situation) => {
    expect(
      situationOf({ ...OFFER, status, availableAmount: amount(available) })
    ).toBe(situation)
  })
})

describe("findTakeProblem", () => {
  const problem = (
    request: Partial<OrderRequest> = {},
    offer: Partial<OfferToTake> = {}
  ) =>
    findTakeProblem(
      { ...OFFER, ...offer },
      { userId: "other", isArbiter: false, amount: amount("20"), ...request }
    )

  it.each(["10", "20", "40"])("lets another person take %s", (value) => {
    expect(problem({ amount: amount(value) })).toBeNull()
  })

  it("lets another person take the maximum", () => {
    expect(
      problem({ amount: amount("50") }, { availableAmount: amount("50") })
    ).toBeNull()
  })

  it("§2: refuses the author and the arbiter (OD-B06)", () => {
    expect(problem({ userId: "author" })).toBe("OWN_OFFER")
    expect(problem({ isArbiter: true })).toBe("ARBITER_CANNOT_TRADE")
  })

  it("refuses an offer that is withdrawn or sold out", () => {
    expect(problem({}, { status: "WITHDRAWN" })).toBe("OFFER_WITHDRAWN")
    expect(problem({}, { availableAmount: amount("9") })).toBe("OFFER_SOLD_OUT")
  })

  it("refuses an amount out of the limits or above what is left", () => {
    expect(problem({ amount: amount("9.9999999") })).toBe(
      "AMOUNT_OUT_OF_LIMITS"
    )
    expect(problem({ amount: amount("50.0000001") })).toBe(
      "AMOUNT_OUT_OF_LIMITS"
    )
    expect(problem({ amount: amount("40.0000001") })).toBe(
      "NOT_ENOUGH_LIQUIDITY"
    )
  })
})
