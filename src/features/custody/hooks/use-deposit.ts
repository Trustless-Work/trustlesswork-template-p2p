"use client"

import { useEffect, useRef } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"

import { orderQueryKeys } from "@/lib/query-keys"

import type { DepositStatus } from "../schemas/deposit.schema"
import {
  confirmTransaction,
  readDeposit,
  readDepositOrder,
} from "../services/deposit.service"
import { escrowKeys } from "./use-escrow-panel"

/** custody-api.md "What the client does (#51)". */
export const CONFIRM_MS = 3_000
/** The buyer only watches; the seller's own actions refresh the seller's page. */
export const WATCH_MS = 10_000

export const depositKeys = {
  order: (orderId: string) => ["custody", "deposit-order", orderId] as const,
  status: (orderId: string) => ["custody", "deposit", orderId] as const,
  confirm: (orderId: string, txId: string) =>
    ["custody", "confirm", orderId, txId] as const,
}

/** Who looks and what is deposited: they never change, so they are read once. */
export function useDepositOrder(orderId: string) {
  return useQuery({
    queryKey: depositKeys.order(orderId),
    queryFn: ({ signal }) => readDepositOrder(orderId, signal),
    staleTime: Infinity,
  })
}

const isChecking = (status: DepositStatus | undefined) =>
  status?.step === "VERIFY" && status.check?.result === "pending"

/** A transaction on its way (`WAIT`): it is confirmed until it lands, or the escrow is recorded. */
const waitingFor = (status: DepositStatus | undefined) =>
  status?.step === "WAIT" ? status.transaction : null

/** Where the order changed on the server: the order and the escrow panel are read again. */
const signatureOf = (status: DepositStatus | undefined) =>
  status
    ? [
        status.step,
        status.contractId,
        status.transaction?.id,
        status.transaction?.status,
        status.transaction?.orderState,
      ].join("|")
    : ""

/**
 * The deposit as the server sees it. The page keeps no step of its own: a reload shows the same thing.
 */
export function useDeposit(orderId: string, isWatching: boolean) {
  const client = useQueryClient()
  const status = useQuery({
    queryKey: depositKeys.status(orderId),
    queryFn: ({ signal }) => readDeposit(orderId, signal),
    refetchInterval: ({ state: { data } }) => {
      if (waitingFor(data)) return false
      if (isChecking(data)) return CONFIRM_MS
      return isWatching && data?.step !== null ? WATCH_MS : false
    },
  })

  const waiting = waitingFor(status.data)
  const confirm = useQuery({
    queryKey: depositKeys.confirm(orderId, waiting?.id ?? ""),
    queryFn: ({ signal }) => confirmTransaction(orderId, waiting!.id, signal),
    enabled: waiting !== null,
    refetchInterval: CONFIRM_MS,
  })

  // Each confirmation that is not "still on its way" may have moved the step: read the deposit again.
  // `dataUpdatedAt`: an unchanged answer keeps its object, and the escrow being recorded answers the same.
  const { data: confirmed, dataUpdatedAt: confirmedAt } = confirm
  const isSettled =
    confirmed !== undefined &&
    (confirmed.status !== "SUBMITTED" || confirmed.orderState !== "CREATED")
  useEffect(() => {
    if (isSettled) {
      void client.invalidateQueries({ queryKey: depositKeys.status(orderId) })
    }
  }, [client, confirmedAt, isSettled, orderId])

  const signature = signatureOf(status.data)
  const seen = useRef(signature)
  useEffect(() => {
    if (seen.current === signature) return
    const isFirst = seen.current === ""
    seen.current = signature
    if (isFirst) return
    void client.invalidateQueries({ queryKey: orderQueryKeys.detail(orderId) })
    void client.invalidateQueries({ queryKey: escrowKeys.panel(orderId) })
  }, [client, orderId, signature])

  return status
}
