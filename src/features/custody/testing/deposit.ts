import type {
  DepositOrder,
  DepositStatus,
  TransactionStatus,
} from "../schemas/deposit.schema"

export const CONTRACT =
  "CDSLTSYKNNIKMX67VZNAVRLTRBCTTJ5NP6KHPLKPNCRPTKK2RCSVPDM3"
export const HASH =
  "95751e2e7bb8d7bee06d3c808a705edbdb4efbcf6dffd214aa899efb572c8957"

export function depositOrder(overrides: Partial<DepositOrder> = {}) {
  return {
    role: "seller",
    assetCode: "USDC",
    assetAmount: "50.0000000",
    protocolFeePercent: "0.3",
    platformFeePercent: "1",
    ...overrides,
  } as DepositOrder
}

export function transaction(
  overrides: Partial<TransactionStatus> = {}
): TransactionStatus {
  return {
    id: "tx-1",
    action: "DEPLOY",
    status: "BUILT",
    txHash: HASH,
    errorCode: null,
    orderState: "CREATED",
    check: null,
    ...overrides,
  }
}

export function depositStatus(
  overrides: Partial<DepositStatus> = {}
): DepositStatus {
  return {
    step: "DEPLOY",
    transaction: null,
    contractId: null,
    readiness: {
      xlm: "100",
      hasTrustline: true,
      assetBalance: "80",
      problems: [],
    },
    check: null,
    deadlineAt: "2026-12-24T12:00:00.000Z",
    now: "2026-12-24T11:00:00.000Z",
    ...overrides,
  }
}

export const built = (overrides: Record<string, unknown> = {}) => ({
  id: "tx-1",
  action: "DEPLOY",
  unsignedXdr: "UNSIGNED",
  txHash: HASH,
  expiresAt: "2026-12-24T11:05:00.000Z",
  ...overrides,
})
