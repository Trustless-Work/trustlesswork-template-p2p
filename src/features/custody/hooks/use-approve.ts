"use client"

import { useState } from "react"
import { useQueryClient } from "@tanstack/react-query"

import { HttpError } from "@/lib/http"

import {
  prepareDeposit,
  readDeposit,
  submitTransaction,
} from "../services/deposit.service"
import {
  type DepositProblem,
  type DepositText,
  describeDepositError,
  describeSignError,
  isUnknownResult,
  NO_WALLET,
  RATE_LIMITED,
  UNKNOWN_SEND,
  UNSENT_AFTER_ALL,
} from "../utils/deposit-text"
import { depositKeys } from "./use-deposit"

/** Signs and returns the XDR; the Cavos wallet in the app (`wallet.signXdr`, CV-13). */
export interface Signer {
  signXdr(unsignedXdr: string): Promise<string>
}

interface Signed {
  readonly txId: string
  readonly signedXdr: string
}

export type ApproveState =
  | { readonly phase: "idle" }
  | { readonly phase: "preparing" | "approving" | "sending" | "checking" }
  | { readonly phase: "failed"; readonly problem: DepositProblem }
  /** The approval did not reach the server: the same signed XDR can be sent again. */
  | ({ readonly phase: "unsent"; readonly text: DepositText } & Signed)
  /** The send has an unknown result and the server could not be read: nothing is offered but reading. */
  | ({ readonly phase: "unconfirmed"; readonly text: DepositText } & Signed)

/** Trustless Work answered 429: the same signed XDR is sent again (custody-api.md). */
export const RATE_LIMIT_WAIT_MS = 5_000
const RATE_LIMIT_TRIES = 3

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * One approval of the seller: prepare on the server, sign in the wallet, send. Every step the server
 * confirmed lives on the server; this keeps only what is in flight. A send whose answer is lost is
 * never followed by a new signature: the server is read first.
 */
export function useApprove(orderId: string, signer: Signer | null) {
  const client = useQueryClient()
  const [state, setState] = useState<ApproveState>({ phase: "idle" })

  const refresh = () =>
    client.invalidateQueries({ queryKey: depositKeys.status(orderId) })

  const settleUnknown = async (signed: Signed) => {
    setState({ phase: "checking" })
    try {
      const status = await client.fetchQuery({
        queryKey: depositKeys.status(orderId),
        queryFn: ({ signal }) => readDeposit(orderId, signal),
        staleTime: 0,
      })
      const latest = status.transaction
      if (latest?.id === signed.txId && latest.status === "BUILT") {
        setState({ phase: "unsent", text: UNSENT_AFTER_ALL, ...signed })
      } else {
        // On its way, landed or ended: the server's step says what comes next.
        setState({ phase: "idle" })
      }
    } catch {
      setState({ phase: "unconfirmed", text: UNKNOWN_SEND, ...signed })
    }
  }

  const send = async (signed: Signed) => {
    for (let attempt = 1; ; attempt += 1) {
      setState({ phase: "sending" })
      try {
        await submitTransaction(orderId, signed.txId, signed.signedXdr)
        setState({ phase: "idle" })
        await refresh()
        return
      } catch (error) {
        const isBusy =
          error instanceof HttpError && error.kind === "rate_limited"
        if (isBusy && attempt < RATE_LIMIT_TRIES) {
          await wait(RATE_LIMIT_WAIT_MS)
          continue
        }
        if (isBusy) {
          setState({ phase: "unsent", text: RATE_LIMITED, ...signed })
          return
        }
        if (isUnknownResult(error)) {
          await settleUnknown(signed)
          return
        }
        setState({ phase: "failed", problem: describeDepositError(error) })
        await refresh()
        return
      }
    }
  }

  const approve = async () => {
    setState({ phase: "preparing" })
    let built
    try {
      built = await prepareDeposit(orderId)
    } catch (error) {
      // Nothing is signed yet, so an unknown answer is harmless: the next try gets the same transaction.
      setState({ phase: "failed", problem: describeDepositError(error) })
      await refresh()
      return
    }
    if (!signer) {
      setState({ phase: "failed", problem: NO_WALLET })
      return
    }

    setState({ phase: "approving" })
    let signedXdr: string
    try {
      signedXdr = await signer.signXdr(built.unsignedXdr)
    } catch (error) {
      setState({ phase: "failed", problem: describeSignError(error) })
      return
    }
    await send({ txId: built.id, signedXdr })
  }

  const isBusy =
    state.phase === "preparing" ||
    state.phase === "approving" ||
    state.phase === "sending" ||
    state.phase === "checking"

  return {
    state,
    isBusy,
    approve,
    /** The same signed XDR, never a new signature. */
    sendAgain: () =>
      state.phase === "unsent" ? send(state) : Promise.resolve(),
    checkAgain: () =>
      state.phase === "unconfirmed" ? settleUnknown(state) : Promise.resolve(),
    dismiss: () => {
      if (state.phase === "failed") setState({ phase: "idle" })
    },
  }
}
