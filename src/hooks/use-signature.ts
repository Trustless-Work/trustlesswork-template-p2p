"use client"

import { useState } from "react"

import { HttpError } from "@/lib/http"

/** Signs and returns the XDR; the Cavos wallet in the app (`wallet.signXdr`, CV-13). */
export interface Signer {
  signXdr(unsignedXdr: string): Promise<string>
}

export interface SignatureText {
  readonly title: string
  readonly description: string
}

interface Signed {
  readonly txId: string
  readonly signedXdr: string
}

export type SignatureState<Problem> =
  | { readonly phase: "idle" }
  | { readonly phase: "preparing" | "approving" | "sending" | "checking" }
  | { readonly phase: "failed"; readonly problem: Problem }
  /** The approval did not reach the server: the same signed XDR can be sent again. */
  | ({ readonly phase: "unsent"; readonly text: SignatureText } & Signed)
  /** The send has an unknown result and the server could not be read: nothing is offered but reading. */
  | ({ readonly phase: "unconfirmed"; readonly text: SignatureText } & Signed)

/** What one kind of transaction does at each step, and how its answers read. */
export interface SignatureSteps<Problem> {
  /** Builds on the server, or gets the same build while it is valid. */
  prepare(): Promise<{ readonly id: string; readonly unsignedXdr: string }>
  submit(txId: string, signedXdr: string): Promise<unknown>
  /** After a lost answer: whether the server still holds this transaction unsent. Throws when it cannot be read. */
  isUnsent(txId: string): Promise<boolean>
  /** Reads the server's state again after every end. */
  refresh(): Promise<unknown>
  /** The transaction is on its way: sent now, or found sent after a lost answer. */
  onSent?(txId: string): void
  readonly text: {
    readonly noWallet: Problem
    readonly unknownSend: SignatureText
    readonly unsentAfterAll: SignatureText
    readonly rateLimited: SignatureText
    /** The server refused: nothing happened, and the code says why. */
    describeError(error: unknown): Problem
    describeSignError(error: unknown): Problem
    /** The answer was lost: the transaction may have been sent. */
    isUnknownResult(error: unknown): boolean
  }
}

/** Trustless Work answered 429: the same signed XDR is sent again (custody-api.md). */
export const RATE_LIMIT_WAIT_MS = 5_000
const RATE_LIMIT_TRIES = 3

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * One signature of a party: prepare on the server, sign in the wallet, send. Every step the server
 * confirmed lives on the server; this keeps only what is in flight. A send whose answer is lost is
 * never followed by a new signature: the server is read first.
 */
export function useSignature<Problem>(
  signer: Signer | null,
  steps: SignatureSteps<Problem>
) {
  const [state, setState] = useState<SignatureState<Problem>>({
    phase: "idle",
  })
  const { text } = steps

  const settleUnknown = async (signed: Signed) => {
    setState({ phase: "checking" })
    let isUnsent: boolean
    try {
      isUnsent = await steps.isUnsent(signed.txId)
    } catch {
      setState({ phase: "unconfirmed", text: text.unknownSend, ...signed })
      return
    }
    if (isUnsent) {
      setState({ phase: "unsent", text: text.unsentAfterAll, ...signed })
    } else {
      // On its way, landed or ended: the server's step says what comes next.
      setState({ phase: "idle" })
      steps.onSent?.(signed.txId)
    }
  }

  const send = async (signed: Signed) => {
    for (let attempt = 1; ; attempt += 1) {
      setState({ phase: "sending" })
      try {
        await steps.submit(signed.txId, signed.signedXdr)
        setState({ phase: "idle" })
        steps.onSent?.(signed.txId)
        await steps.refresh()
        return
      } catch (error) {
        const isBusy =
          error instanceof HttpError && error.kind === "rate_limited"
        if (isBusy && attempt < RATE_LIMIT_TRIES) {
          await wait(RATE_LIMIT_WAIT_MS)
          continue
        }
        if (isBusy) {
          setState({ phase: "unsent", text: text.rateLimited, ...signed })
          return
        }
        if (text.isUnknownResult(error)) {
          await settleUnknown(signed)
          return
        }
        setState({ phase: "failed", problem: text.describeError(error) })
        await steps.refresh()
        return
      }
    }
  }

  const approve = async () => {
    setState({ phase: "preparing" })
    let built
    try {
      built = await steps.prepare()
    } catch (error) {
      // Nothing is signed yet, so an unknown answer is harmless: the next try gets the same transaction.
      setState({ phase: "failed", problem: text.describeError(error) })
      await steps.refresh()
      return
    }
    if (!signer) {
      setState({ phase: "failed", problem: text.noWallet })
      return
    }

    setState({ phase: "approving" })
    let signedXdr: string
    try {
      signedXdr = await signer.signXdr(built.unsignedXdr)
    } catch (error) {
      setState({ phase: "failed", problem: text.describeSignError(error) })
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
