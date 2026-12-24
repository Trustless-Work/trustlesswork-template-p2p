import { describe, expect, it } from "vitest"

import { offerSchema } from "./offer.schema"

const ACCOUNT = "01890a5d-ac96-774b-bcce-b302099a8057"
const SALE = {
  direction: "SELL",
  fiatCurrency: "EUR",
  price: "0.92",
  minAmount: "10",
  maxAmount: "50",
  totalAmount: "100",
  paymentWindowMinutes: 30,
  paymentMethods: [{ methodCode: "SEPA", paymentAccountId: ACCOUNT }],
}

const pathsOf = (value: unknown) =>
  offerSchema.safeParse(value).error?.issues.map(({ path }) => path.join("."))

describe("offerSchema", () => {
  it("keeps only the fields of an offer", () => {
    expect(
      offerSchema.parse({ ...SALE, authorId: "x", availableAmount: "9999" })
    ).toEqual(SALE)
  })

  it("puts each problem of the domain in its field", () => {
    expect(
      pathsOf({ ...SALE, price: "0", maxAmount: "5", paymentMethods: [] })
    ).toEqual(["price", "maxAmount", "paymentMethods"])
  })

  it.each([
    ["direction", { ...SALE, direction: "TRADE" }],
    ["price", { ...SALE, price: 0.92 }],
    ["paymentWindowMinutes", { ...SALE, paymentWindowMinutes: "30" }],
    [
      "paymentMethods.0.paymentAccountId",
      {
        ...SALE,
        paymentMethods: [{ methodCode: "SEPA", paymentAccountId: "1" }],
      },
    ],
  ])("refuses a value of another type in %s", (path, value) => {
    expect(pathsOf(value)).toEqual([path])
  })
})
