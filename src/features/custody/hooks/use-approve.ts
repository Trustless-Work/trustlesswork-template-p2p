"use client"

import { useQueryClient } from "@tanstack/react-query"

import {
  type Signer,
  type SignatureState,
  useSignature,
} from "@/hooks/use-signature"

import {
  prepareDeposit,
  readDeposit,
  submitTransaction,
} from "../services/deposit.service"
import {
  type DepositProblem,
  describeDepositError,
  describeSignError,
  isUnknownResult,
  NO_WALLET,
  RATE_LIMITED,
  UNKNOWN_SEND,
  UNSENT_AFTER_ALL,
} from "../utils/deposit-text"
import { depositKeys } from "./use-deposit"

export type ApproveState = SignatureState<DepositProblem>

/**
 * One approval of the seller's deposit: the shared signature steps, with the deposit's build, its
 * status and its words.
 */
export function useApprove(orderId: string, signer: Signer | null) {
  const client = useQueryClient()

  return useSignature(signer, {
    prepare: () => prepareDeposit(orderId),
    submit: (txId, signedXdr) => submitTransaction(orderId, txId, signedXdr),
    isUnsent: async (txId) => {
      const status = await client.fetchQuery({
        queryKey: depositKeys.status(orderId),
        queryFn: ({ signal }) => readDeposit(orderId, signal),
        staleTime: 0,
      })
      const latest = status.transaction
      return latest?.id === txId && latest.status === "BUILT"
    },
    refresh: () =>
      client.invalidateQueries({ queryKey: depositKeys.status(orderId) }),
    text: {
      noWallet: NO_WALLET,
      unknownSend: UNKNOWN_SEND,
      unsentAfterAll: UNSENT_AFTER_ALL,
      rateLimited: RATE_LIMITED,
      describeError: describeDepositError,
      describeSignError,
      isUnknownResult,
    },
  })
}
