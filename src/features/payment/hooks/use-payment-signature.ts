"use client"

import { useEffect, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"

import { useSignature } from "@/hooks/use-signature"
import { useWallet } from "@/hooks/use-wallet"
import { orderQueryKeys } from "@/lib/query-keys"

import type { SignedAction } from "../schemas/payment.schema"
import {
  confirmTransaction,
  preparePaymentNotice,
  prepareRelease,
  submitTransaction,
} from "../services/payment.service"
import {
  describePaymentError,
  describeSignError,
  isUnknownResult,
  NO_WALLET,
  type Phase,
  RATE_LIMITED,
  UNKNOWN_SEND,
  UNSENT_AFTER_ALL,
} from "../utils/payment-text"
import { paymentKeys } from "./use-payment-details"

/** As the deposit (custody-api.md): the network is read every 3 s until the transaction ends. */
export const CONFIRM_MS = 3_000

const PREPARE: Readonly<
  Record<
    SignedAction,
    (orderId: string) => Promise<{ id: string; unsignedXdr: string }>
  >
> = {
  MARK_PAID: preparePaymentNotice,
  APPROVE_AND_RELEASE: prepareRelease,
}

/**
 * One signature of a party for this order: the shared steps, then the network, until the server
 * moves the order. The page never moves the order itself: the room shows the state the server
 * answers.
 */
export function usePaymentSignature(
  orderId: string,
  action: SignedAction,
  /** The server says this signature of the caller is on its way (a reload, another tab). */
  inFlightId: string | null
) {
  const client = useQueryClient()
  const { wallet } = useWallet()
  const [sentId, setSentId] = useState(inFlightId)
  // Each new one the server reports is followed as if this page had sent it. Kept once seen, so
  // its end still shows after the order stops reporting it.
  const [seenId, setSeenId] = useState(inFlightId)
  if (inFlightId !== seenId) {
    setSeenId(inFlightId)
    if (inFlightId) setSentId(inFlightId)
  }
  const refreshOrder = () =>
    client.invalidateQueries({ queryKey: orderQueryKeys.detail(orderId) })

  const signature = useSignature(wallet, {
    prepare: () => PREPARE[action](orderId),
    submit: (txId, signedXdr) => submitTransaction(orderId, txId, signedXdr),
    isUnsent: async (txId) =>
      (await confirmTransaction(orderId, txId)).status === "BUILT",
    refresh: refreshOrder,
    onSent: setSentId,
    text: {
      noWallet: NO_WALLET,
      unknownSend: UNKNOWN_SEND,
      unsentAfterAll: UNSENT_AFTER_ALL,
      rateLimited: RATE_LIMITED,
      describeError: (error) => describePaymentError(action, error),
      describeSignError,
      isUnknownResult,
    },
  })

  const confirm = useQuery({
    queryKey: paymentKeys.confirm(orderId, sentId ?? ""),
    queryFn: ({ signal }) => confirmTransaction(orderId, sentId!, signal),
    enabled: sentId !== null,
    refetchInterval: ({ state: { data } }) =>
      data?.status === "FAILED" || data?.status === "EXPIRED"
        ? false
        : CONFIRM_MS,
  })

  // Each answer that is not "on its way" may have moved the order: the room reads it again.
  const { data: confirmed, dataUpdatedAt } = confirm
  const hasLanded = confirmed !== undefined && confirmed.status !== "SUBMITTED"
  useEffect(() => {
    if (hasLanded) {
      void client.invalidateQueries({
        queryKey: orderQueryKeys.detail(orderId),
      })
    }
  }, [client, dataUpdatedAt, hasLanded, orderId])

  const ended =
    confirmed?.status === "FAILED" || confirmed?.status === "EXPIRED"
      ? { status: confirmed.status, errorCode: confirmed.errorCode }
      : null
  const isFollowing = sentId !== null && ended === null
  const { state } = signature

  let phase: Phase | null = null
  if (
    state.phase === "preparing" ||
    state.phase === "approving" ||
    state.phase === "sending" ||
    state.phase === "checking"
  ) {
    phase = state.phase
  } else if (isFollowing) {
    phase = confirmed?.status === "CONFIRMED" ? "recording" : "confirming"
  }

  return {
    state,
    phase,
    ended,
    /** Sent, and Trustless Work answered with a code: it can still land. */
    sendProblem:
      isFollowing && confirmed?.status === "SUBMITTED"
        ? confirmed.errorCode
        : null,
    /** Sent and not ended: the page only follows it, with no button. */
    isFollowing,
    /** Nothing may be signed meanwhile: a signature is in flight or on its way. */
    isWorking:
      signature.isBusy ||
      state.phase === "unsent" ||
      state.phase === "unconfirmed" ||
      isFollowing,
    approve: () => {
      setSentId(null)
      return signature.approve()
    },
    sendAgain: signature.sendAgain,
    checkAgain: signature.checkAgain,
    reload: () => {
      signature.dismiss()
      return refreshOrder()
    },
  }
}
