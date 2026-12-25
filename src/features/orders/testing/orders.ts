import type { OfferToAccept } from "../utils/plan-order"

const LATER = () => new Date(Date.now() + 600_000).toISOString()

/** An order of the list, as the server answers it. */
export function orderResponse(overrides: Record<string, unknown> = {}) {
  return {
    id: "o1",
    role: "buyer",
    state: "CREATED",
    assetCode: "USDC",
    assetAmount: "50",
    fiatCurrency: "EUR",
    fiatAmount: "46",
    price: "0.92",
    paymentMethodCode: "SEPA",
    counterparty: { displayName: "Ana", shortAddress: "GABC…WXYZ" },
    deadlineAt: LATER(),
    needsAction: false,
    createdAt: "2026-12-23T10:00:00.000Z",
    ...overrides,
  }
}

/** One order, as the server answers it. */
export function orderDetailResponse(overrides: Record<string, unknown> = {}) {
  return {
    ...orderResponse(),
    buyer: { displayName: null, shortAddress: "GBUY…WXYZ" },
    seller: { displayName: "Ana", shortAddress: "GABC…WXYZ" },
    paymentWindowMinutes: 30,
    protocolFeePercent: "0.3",
    platformFeePercent: "1",
    protocolFee: "0.1500000",
    platformFee: "0.5000000",
    estimatedNetAmount: "49.35",
    isSettling: false,
    isHeld: false,
    inFlight: null,
    actions: ["BUYER_CANCELLATION"],
    history: [historyEntry()],
    now: new Date().toISOString(),
    ...overrides,
  }
}

export function historyEntry(overrides: Record<string, unknown> = {}) {
  return {
    sequence: 0,
    toState: "CREATED",
    actorRole: "BUYER",
    reason: "OFFER_ACCEPTED",
    createdAt: "2026-12-23T10:00:00.000Z",
    txHash: null,
    ...overrides,
  }
}

export function offerToAccept(
  overrides: Partial<Record<keyof OfferToAccept, unknown>> = {}
) {
  return {
    id: "offer-1",
    direction: "SELL",
    assetCode: "USDC",
    fiatCurrency: "EUR",
    price: "0.92",
    minAmount: "10",
    maxAmount: "50",
    availableAmount: "40",
    paymentWindowMinutes: 30,
    methodCodes: ["SEPA"],
    author: { displayName: "Ana", shortAddress: "GABC…WXYZ" },
    ...overrides,
  } as OfferToAccept
}
