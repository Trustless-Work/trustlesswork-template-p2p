import { z } from "zod"

import { DEPOSIT_STEPS } from "@/domain/deposit"
import { DEPOSIT_CHECK_REASONS } from "@/domain/deposit-verification"
import { ORDER_ROLES, ORDER_STATES } from "@/domain/order"
import { isDecimalAmount } from "@/types"

/** `specs/008-custody/contracts/custody-api.md`. */
const ACTIONS = ["DEPLOY", "FUND"] as const
const STATUSES = [
  "BUILT",
  "SUBMITTED",
  "CONFIRMED",
  "FAILED",
  "EXPIRED",
] as const
export const READINESS_PROBLEMS = ["NO_XLM", "NO_TRUSTLINE", "NO_USDC"] as const

const checkSchema = z.union([
  z.object({ result: z.literal("pass"), reason: z.null() }),
  z.object({
    result: z.enum(["pending", "failed"]),
    reason: z.enum(DEPOSIT_CHECK_REASONS),
  }),
])

export const transactionStatusSchema = z.object({
  id: z.string(),
  // The confirm route also answers for transactions other than the deposit's.
  action: z.string(),
  status: z.enum(STATUSES),
  txHash: z.string(),
  errorCode: z.string().nullable(),
  orderState: z.enum(ORDER_STATES),
  check: checkSchema.nullable(),
})

export const depositStatusSchema = z.object({
  step: z.enum(DEPOSIT_STEPS).nullable(),
  transaction: transactionStatusSchema.nullable(),
  contractId: z.string().nullable(),
  readiness: z
    .object({
      xlm: z.string(),
      hasTrustline: z.boolean(),
      assetBalance: z.string(),
      problems: z.array(z.enum(READINESS_PROBLEMS)),
    })
    .nullable(),
  check: checkSchema.nullable(),
  deadlineAt: z.string(),
  now: z.string(),
})

export const builtTransactionSchema = z.object({
  id: z.string(),
  action: z.enum(ACTIONS),
  unsignedXdr: z.string(),
  txHash: z.string(),
  expiresAt: z.string(),
})

/** What the deposit needs of the order: who looks, and what is deposited. Both come from the server. */
export const depositOrderSchema = z.object({
  role: z.enum([...ORDER_ROLES, "arbiter"]),
  assetCode: z.string(),
  assetAmount: z.string().refine(isDecimalAmount),
  /** Frozen in the order at acceptance (BR-03): an excess returned pays these too (OD-B17). */
  protocolFeePercent: z.string(),
  platformFeePercent: z.string(),
})

export type TransactionStatus = z.infer<typeof transactionStatusSchema>
export type DepositStatus = z.infer<typeof depositStatusSchema>
export type BuiltTransaction = z.infer<typeof builtTransactionSchema>
export type DepositOrder = z.infer<typeof depositOrderSchema>
export type DepositCheck = NonNullable<DepositStatus["check"]>
export type ReadinessProblem = (typeof READINESS_PROBLEMS)[number]
