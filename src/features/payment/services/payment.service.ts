import { http } from "@/lib/http"

import {
  type BuiltTransaction,
  builtTransactionSchema,
  type PaymentDetails,
  paymentDetailsSchema,
  type ResultOrder,
  resultOrderSchema,
  type TransactionStatus,
  transactionStatusSchema,
} from "../schemas/payment.schema"

const orderPath = (orderId: string) =>
  `/api/orders/${encodeURIComponent(orderId)}`
const transactionPath = (orderId: string, txId: string) =>
  `${orderPath(orderId)}/escrow-transactions/${encodeURIComponent(txId)}`

/** Never cached by the browser (`no-store`), and never written anywhere by the page. */
export async function readPaymentDetails(
  orderId: string,
  signal?: AbortSignal
): Promise<PaymentDetails> {
  return paymentDetailsSchema.parse(
    await http.get(`${orderPath(orderId)}/payment-details`, { signal })
  )
}

/** The buyer's notice to sign: new, or the same while it is valid (contract §2). */
export async function preparePaymentNotice(
  orderId: string
): Promise<BuiltTransaction> {
  return builtTransactionSchema.parse(
    await http.post(`${orderPath(orderId)}/payment-notice`)
  )
}

/** The seller's release to sign: new, or the same while it is valid (contract §3). */
export async function prepareRelease(
  orderId: string
): Promise<BuiltTransaction> {
  return builtTransactionSchema.parse(
    await http.post(`${orderPath(orderId)}/release`)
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

/** Reads the network again; an unreachable network answers the current status. */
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

/** The order once more, for its result: the room's copy does not keep it. */
export async function readResult(
  orderId: string,
  signal?: AbortSignal
): Promise<ResultOrder> {
  return resultOrderSchema.parse(await http.get(orderPath(orderId), { signal }))
}
