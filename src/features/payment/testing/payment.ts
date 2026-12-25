/** `GET …/payment-details`, as the server answers it (contract §1). */
export function paymentDetails(overrides: Record<string, unknown> = {}) {
  return {
    methodCode: "SEPA",
    methodLabel: "SEPA transfer",
    fields: [
      { label: "Account holder", value: "Ana Pérez" },
      { label: "IBAN", value: "DE89370400440532013000" },
    ],
    fiatAmount: "46",
    fiatCurrency: "EUR",
    reference: "7A1B-C2D3",
    paymentDeadlineAt: new Date(Date.now() + 600_000).toISOString(),
    ...overrides,
  }
}

export function builtTransaction(overrides: Record<string, unknown> = {}) {
  return {
    id: "tx-1",
    action: "MARK_PAID",
    unsignedXdr: "UNSIGNED",
    txHash: "ab".repeat(32),
    expiresAt: new Date(Date.now() + 300_000).toISOString(),
    ...overrides,
  }
}

export function transactionStatus(overrides: Record<string, unknown> = {}) {
  return {
    id: "tx-1",
    action: "MARK_PAID",
    status: "SUBMITTED",
    txHash: "ab".repeat(32),
    errorCode: null,
    orderState: "IN_CUSTODY",
    check: null,
    ...overrides,
  }
}

const RELEASE = "cd".repeat(32)
const FUND = "ef".repeat(32)

/** `result` of a completed order (contract §5). */
export function tradeResult(overrides: Record<string, unknown> = {}) {
  return {
    gross: "50.0000000",
    protocolFee: "0.1500000",
    platformFee: "0.5000000",
    net: "49.3500000",
    excessReturned: "0.0000000",
    transactions: [
      { action: "FUND", txHash: FUND },
      { action: "APPROVE_AND_RELEASE", txHash: RELEASE },
    ],
    ...overrides,
  }
}
