import {
  type DeployedEscrow,
  type EscrowConfig,
  escrowMismatches,
} from "./escrow-config"
import { compareAmounts, sumAmounts } from "./money"
import { type DecimalAmount, isDecimalAmount } from "@/types"

/** One per check of data-model "Deposit checks", in its order, plus the reasons of a read. */
export const DEPOSIT_CHECK_REASONS = [
  "CONTRACT_MISMATCH",
  "NOT_INDEXED",
  "ANOMALIES",
  "WRONG_TYPE",
  "ENGAGEMENT_MISMATCH",
  "CONFIG_MISMATCH",
  "DISPUTED_OR_RELEASED",
  "BALANCE_SHORT",
  "SELLER_DEPOSITS_SHORT",
  /** Seller deposits short in the pages read, and more pages than the bound. */
  "DEPOSITS_TRUNCATED",
  /** Trustless Work or the escrow settings could not be read: tried again later. */
  "UNREADABLE",
] as const
export type DepositCheckReason = (typeof DEPOSIT_CHECK_REASONS)[number]

export type DepositCheck =
  | { readonly result: "pass"; readonly reason: null }
  | {
      readonly result: "pending" | "failed"
      readonly reason: DepositCheckReason
    }

/** The read-model summary of the escrow; null while it is not indexed. */
export interface IndexedEscrow {
  readonly contractId: string
  readonly type: string
  readonly contractVersion: string
  readonly anomalies: readonly unknown[]
  readonly lastLedgerSeq: number
  readonly engagementId: string
}

export interface ChainEscrow extends DeployedEscrow {
  readonly contractId: string
  readonly dispute: { readonly isDisputed: boolean; readonly resolved: boolean }
  readonly released: boolean
}

export interface EscrowDepositRow {
  readonly fromAddress: string
  /** Text: any token can be sent, with any decimals. */
  readonly amount: string
  readonly assetContractId: string
}

export interface DepositReads {
  readonly indexed: IndexedEscrow | null
  readonly onChain: ChainEscrow
  /** The chain-authoritative balance (`escrow-balances`), not the on-chain escrow read. */
  readonly balance: DecimalAmount
  readonly deposits: readonly EscrowDepositRow[]
  /**
   * False when paging stopped at the bound with more to read. Sums only grow, so unread pages
   * matter only while the seller's deposits read so far are short.
   */
  readonly depositsComplete: boolean
}

export interface ExpectedDeposit {
  readonly orderId: string
  /** `Escrow.contractId`: the one this order's deploy returned. */
  readonly contractId: string
  readonly sellerAddress: string
  readonly amount: DecimalAmount
  readonly config: EscrowConfig
  /** Ledger of the confirmed fund: the read-model must have reached it. */
  readonly fundLedger: number | null
}

type Outcome = "pass" | "pending" | "failed"

/**
 * Only deposits from the seller's wallet in the escrow asset count. Anything else is excess: it
 * neither counts nor blocks (escrow-integration §7, BR-02).
 */
export function sellerDeposits(
  deposits: readonly EscrowDepositRow[],
  sellerAddress: string,
  assetContractId: string
): DecimalAmount {
  return sumAmounts(
    deposits.flatMap(({ fromAddress, amount, assetContractId: asset }) =>
      fromAddress === sellerAddress &&
      asset === assetContractId &&
      isDecimalAmount(amount)
        ? [amount]
        : []
    )
  )
}

/** The seller's deposits in the escrow asset reach the order amount. */
export function isCovered(
  deposits: readonly EscrowDepositRow[],
  sellerAddress: string,
  assetContractId: string,
  amount: DecimalAmount
): boolean {
  return (
    compareAmounts(
      sellerDeposits(deposits, sellerAddress, assetContractId),
      amount
    ) >= 0
  )
}

/**
 * escrow-integration §7 over data read from the chain and the read-model. All checks run; a failure
 * wins over a pending one, and the first in the table order is the reason. Lag is pending, never
 * failed.
 */
export function verifyDeposit(
  expected: ExpectedDeposit,
  reads: DepositReads
): DepositCheck {
  const { indexed, onChain } = reads
  const ifIndexed = (isWrong: (escrow: IndexedEscrow) => boolean): Outcome =>
    indexed === null ? "pass" : isWrong(indexed) ? "failed" : "pass"

  const checks: [DepositCheckReason, Outcome][] = [
    [
      "CONTRACT_MISMATCH",
      onChain.contractId !== expected.contractId ||
      (indexed !== null && indexed.contractId !== expected.contractId)
        ? "failed"
        : "pass",
    ],
    [
      "NOT_INDEXED",
      indexed === null ||
      (expected.fundLedger !== null &&
        indexed.lastLedgerSeq < expected.fundLedger)
        ? "pending"
        : "pass",
    ],
    ["ANOMALIES", ifIndexed((escrow) => escrow.anomalies.length > 0)],
    [
      "WRONG_TYPE",
      ifIndexed(
        (escrow) =>
          escrow.type !== "single-release" || escrow.contractVersion !== "v2"
      ),
    ],
    [
      "ENGAGEMENT_MISMATCH",
      ifIndexed((escrow) => escrow.engagementId !== expected.orderId),
    ],
    [
      "CONFIG_MISMATCH",
      escrowMismatches(expected.config, onChain).length > 0 ? "failed" : "pass",
    ],
    [
      "DISPUTED_OR_RELEASED",
      onChain.dispute.isDisputed || onChain.dispute.resolved || onChain.released
        ? "failed"
        : "pass",
    ],
    [
      "BALANCE_SHORT",
      compareAmounts(reads.balance, expected.amount) < 0 ? "pending" : "pass",
    ],
    [
      // Short with pages left unread: the seller's deposit may be hidden behind them.
      reads.depositsComplete ? "SELLER_DEPOSITS_SHORT" : "DEPOSITS_TRUNCATED",
      isCovered(
        reads.deposits,
        expected.sellerAddress,
        expected.config.trustline.contractId,
        expected.amount
      )
        ? "pass"
        : "pending",
    ],
  ]

  for (const result of ["failed", "pending"] as const) {
    const found = checks.find(([, outcome]) => outcome === result)
    if (found) return { result, reason: found[0] }
  }
  return { result: "pass", reason: null }
}
