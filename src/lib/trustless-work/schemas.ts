import { z } from "zod"

import {
  type DecimalAmount,
  isDecimalAmount,
  isStellarContractAddress,
  isTransactionHash,
  type StellarContractAddress,
  type TransactionHash,
} from "@/types"

import { fromApiNumber, isApiNumber } from "./amounts"

// Written from live answers of the beta API (research §1), not from the SDK types, which
// lag the API. Extra fields are allowed and dropped; a missing or malformed one fails.

const decimalString = z.custom<DecimalAmount>(isDecimalAmount, {
  message: "Expected a decimal amount",
})
/** On-chain reads send amounts as JSON numbers (TW-API-6). */
const apiNumber = z
  .custom<number>(isApiNumber, { message: "Expected an amount below 10^8" })
  .transform(fromApiNumber)
const contractId = z.custom<StellarContractAddress>(isStellarContractAddress, {
  message: "Expected a contract address",
})
const txHash = z.custom<TransactionHash>(isTransactionHash, {
  message: "Expected a transaction hash",
})
/** Read-model ledgers are numeric strings. */
const ledgerString = z
  .string()
  .regex(/^\d{1,15}$/)
  .transform(Number)
const ledgerNumber = z.number().int().nonnegative()

/** Code and trace are stored as they come, in columns of 80 characters (`errorCode`, `twTraceId`). */
const STORED_TEXT_MAX = 80

/**
 * RFC 9457 body of every Trustless Work error (TW-API-5). A longer code is not a code: the
 * answer counts as unexpected. A longer trace is dropped.
 */
export const problemDetailsSchema = z.object({
  type: z.string(),
  title: z.string(),
  status: z.number().int(),
  code: z.string().min(1).max(STORED_TEXT_MAX),
  detail: z.string(),
  instance: z.string().optional(),
  traceId: z.string().max(STORED_TEXT_MAX).optional().catch(undefined),
  extensions: z.record(z.string(), z.unknown()).optional(),
})

/** Every build answer but deploy's (TW-SDK-3). */
export const buildTransactionSchema = z.object({
  unsignedXdr: z.string().min(1),
  txHash,
})
export type BuiltTransaction = z.infer<typeof buildTransactionSchema>

/** Deploy also predicts the address of the new escrow (TW-TX-2). */
export const deployBuildSchema = buildTransactionSchema.extend({ contractId })
export type BuiltDeploy = z.infer<typeof deployBuildSchema>

const SEND_CODES = {
  STELLAR_TX_SUBMITTED: "submitted",
  STELLAR_TX_SUBMITTED_INDEXER_LAGGING: "indexer_lagging",
} as const

/**
 * The three answers of `send-transaction` (TW-TX-3): branch on `code` when present, else
 * on `contractId`. The `escrow` of a deploy is not kept: the chain is read instead.
 */
export const sendTransactionSchema = z
  .object({
    txHash,
    ledger: ledgerNumber,
    code: z
      .enum(["STELLAR_TX_SUBMITTED", "STELLAR_TX_SUBMITTED_INDEXER_LAGGING"])
      .optional(),
    contractId: contractId.optional(),
  })
  .transform((answer, context) => {
    if (answer.code !== undefined) {
      return {
        result: SEND_CODES[answer.code],
        txHash: answer.txHash,
        ledger: answer.ledger,
      } as const
    }
    if (answer.contractId !== undefined) {
      return {
        result: "deployed",
        txHash: answer.txHash,
        ledger: answer.ledger,
        contractId: answer.contractId,
      } as const
    }
    context.addIssue({ code: "custom", message: "Neither code nor contractId" })
    return z.NEVER
  })
export type SentTransaction = z.output<typeof sendTransactionSchema>

/**
 * A deposit row of the read-model (`assetInfo`, not the SDK's `asset`). Anyone can send any token
 * to an escrow: the amount is kept as text, so a token with more decimals cannot break the read.
 * Whoever counts it checks the asset first, then the amount (escrow-integration §7).
 */
const depositSchema = z.object({
  fromAddress: z.string().min(1),
  amount: z.string().min(1),
  txHash,
  ledgerSeq: ledgerString,
  ledgerClosedAt: z.string(),
  assetInfo: z.object({ contractId }),
})
export type EscrowDeposit = z.infer<typeof depositSchema>

/** `GET /escrows/{contractId}`: summary, first deposits and their flags. */
export const escrowDetailSchema = z.object({
  escrow: z.object({
    contractId,
    type: z.string(),
    contractVersion: z.string(),
    status: z.string(),
    anomalies: z.array(z.unknown()),
    amount: decimalString,
    balance: decimalString,
    asset: z.object({ contractId, decimals: z.number().int() }),
    lastLedgerSeq: ledgerString,
    snapshot: z.object({ engagementId: z.string() }),
  }),
  deposits: z.array(depositSchema),
  depositsHasMore: z.boolean(),
  depositsTotal: z.number().int().nonnegative(),
})
export type EscrowDetail = z.infer<typeof escrowDetailSchema>

/** `GET /escrows/{contractId}/deposits` (TW-API-8). */
export const depositsPageSchema = z.object({
  data: z.array(depositSchema),
  hasMore: z.boolean(),
  nextCursor: z.string().nullable(),
})
export type EscrowDepositsPage = z.infer<typeof depositsPageSchema>

/**
 * An event of the read-model (`GET /escrows/{contractId}/events`, T014). `actor` came null on every
 * live row: who signed is in `payload` (`signer`, `funder`, `admin`, …). `topics` is not used.
 */
const escrowEventSchema = z.object({
  kind: z.string().min(1).max(64),
  actor: z.string().nullable(),
  ledgerSeq: ledgerString,
  txHash,
  ledgerClosedAt: z.string(),
  payload: z.record(z.string(), z.unknown()),
})
export type EscrowEvent = z.infer<typeof escrowEventSchema>

export const eventsPageSchema = z.object({
  data: z.array(escrowEventSchema),
  hasMore: z.boolean(),
  nextCursor: z.string().nullable(),
})
export type EscrowEventsPage = z.infer<typeof eventsPageSchema>

/** `GET /escrow/single-release/v2/{contractId}`: `get_escrow` on the contract. */
export const onChainEscrowSchema = z.object({
  contractId,
  engagementId: z.string(),
  amount: apiNumber,
  /** A percent (`1` = 1 %), not an asset amount (TW-API-7). */
  platformFee: z.number().nonnegative(),
  trustline: z.object({ address: z.string() }),
  roles: z.object({
    approvers: z.array(z.string()),
    serviceProviders: z.array(z.string()),
    releaseSigners: z.array(z.string()),
    disputeResolvers: z.array(z.string()),
    receiver: z.string(),
    platform: z.string(),
    admin: z.string(),
    observers: z.array(z.string()).default([]),
  }),
  milestones: z.array(
    z.object({
      description: z.string(),
      status: z.string(),
      approvals: z.object({
        target: z.number().int(),
        approvalCount: z.number().int(),
        approvedBy: z.array(z.string()),
      }),
    })
  ),
  dispute: z.object({ isDisputed: z.boolean(), resolved: z.boolean() }),
  released: z.boolean(),
})
export type OnChainEscrow = z.infer<typeof onChainEscrowSchema>

/** `GET /escrow/single-release/v2/escrow-balances?addresses=…`. */
export const escrowBalancesSchema = z.array(
  z.object({ address: contractId, balance: apiNumber })
)
