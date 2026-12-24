import { http } from "@/lib/http"

import {
  type BuiltTransaction,
  builtTransactionSchema,
  type DepositOrder,
  depositOrderSchema,
  type DepositStatus,
  depositStatusSchema,
  type TransactionStatus,
  transactionStatusSchema,
} from "../schemas/deposit.schema"

const orderPath = (orderId: string) =>
  `/api/orders/${encodeURIComponent(orderId)}`
const transactionPath = (orderId: string, txId: string) =>
  `${orderPath(orderId)}/escrow-transactions/${encodeURIComponent(txId)}`

export async function readDepositOrder(
  orderId: string,
  signal?: AbortSignal
): Promise<DepositOrder> {
  return depositOrderSchema.parse(
    await http.get(orderPath(orderId), { signal })
  )
}

export async function readDeposit(
  orderId: string,
  signal?: AbortSignal
): Promise<DepositStatus> {
  return depositStatusSchema.parse(
    await http.get(`${orderPath(orderId)}/deposit`, { signal })
  )
}

/** The next transaction to sign: new, or the one still waiting for its signature. */
export async function prepareDeposit(
  orderId: string
): Promise<BuiltTransaction> {
  return builtTransactionSchema.parse(
    await http.post(`${orderPath(orderId)}/deposit`)
  )
}

export async function submitTransaction(
  orderId: string,
  txId: string,
  signedXdr: string
): Promise<TransactionStatus> {
  return transactionStatusSchema.parse(
    await http.post(`${transactionPath(orderId, txId)}/submit`, { signedXdr })
  )
}

/** Reads the network again; never an error for an unreachable network, only the current status. */
export async function confirmTransaction(
  orderId: string,
  txId: string,
  signal?: AbortSignal
): Promise<TransactionStatus> {
  return transactionStatusSchema.parse(
    await http.post(`${transactionPath(orderId, txId)}/confirm`, undefined, {
      signal,
    })
  )
}
