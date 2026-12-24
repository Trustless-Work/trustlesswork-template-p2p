import type { OwnOffer } from "../schemas/offer-response.schema"

/** An offer as the server answers it. */
export function offerResponse(
  overrides: Partial<Record<keyof OwnOffer, unknown>> = {}
) {
  return {
    id: "o1",
    direction: "SELL",
    situation: "ACTIVE",
    assetCode: "USDC",
    fiatCurrency: "EUR",
    price: "0.92",
    minAmount: "10",
    maxAmount: "50",
    totalAmount: "100",
    availableAmount: "70",
    paymentWindowMinutes: 30,
    methodCodes: ["SEPA", "WISE"],
    createdAt: "2026-12-23T10:00:00.000Z",
    author: { displayName: "Ana", shortAddress: "GABC…WXYZ" },
    isOwn: false,
    orderCount: 0,
    ...overrides,
  }
}
