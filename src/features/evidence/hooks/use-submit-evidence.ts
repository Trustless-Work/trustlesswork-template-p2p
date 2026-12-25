"use client"

import { useState } from "react"
import { useQueryClient } from "@tanstack/react-query"

import type { EvidenceContext, EvidenceTextKind } from "@/domain/evidence"
import type { ErrorText } from "@/helpers/request-error.helper"
import { HttpError } from "@/lib/http"

import type {
  EvidenceItem,
  EvidenceList,
} from "../schemas/evidence-response.schema"
import {
  listEvidence,
  submitText,
  uploadFile,
} from "../services/evidence.service"
import {
  describeEvidenceError,
  isUnknownResult,
  UNKNOWN_RESULT,
} from "../utils/evidence-text"
import { evidenceKey } from "./use-evidence"

export type EvidenceInput =
  | { readonly kind: "FILE"; readonly file: File }
  | { readonly kind: EvidenceTextKind; readonly text: string }

export type SubmitState =
  | { readonly status: "idle" }
  | { readonly status: "sending"; readonly progress: number | null }
  | { readonly status: "checking" }
  | {
      readonly status: "failed"
      readonly error: ErrorText
      /** The order, the dispute or the count changed: the list should be read again. */
      readonly isStale?: boolean
    }
  /** Lost answer and the list could not be read: nothing can be offered until it is. */
  | {
      readonly status: "unconfirmed"
      readonly error: ErrorText
      /** "Read the list again" is reading it. */
      readonly isReading?: boolean
    }

const STALE_CODES = new Set([
  "ORDER_STATE_NOT_ALLOWED",
  "EVIDENCE_LIMIT_REACHED",
  "TEXT_LIMIT_REACHED",
  "EVIDENCE_NOT_ALLOWED",
])

async function sha256Of(file: File): Promise<string | null> {
  const subtle = globalThis.crypto?.subtle
  if (!subtle) return null
  const digest = await subtle.digest("SHA-256", await file.arrayBuffer())
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0")
  ).join("")
}

/**
 * Sends one item. The server decides: nothing counts as saved before its 201. When the answer is
 * lost, the list is read again and searched for the item before another try is offered, because
 * evidence cannot be deleted and a blind retry would leave a permanent duplicate.
 */
export function useSubmitEvidence(
  orderId: string,
  context: EvidenceContext,
  onSubmitted: (id: string, kind: EvidenceInput["kind"]) => void
) {
  const client = useQueryClient()
  const [state, setState] = useState<SubmitState>({ status: "idle" })
  const [pending, setPending] = useState<{
    input: EvidenceInput
    knownIds: ReadonlySet<string>
    sha256: string | null
  } | null>(null)

  const readList = () =>
    client.fetchQuery({
      queryKey: evidenceKey(orderId),
      queryFn: ({ signal }) => listEvidence(orderId, signal),
      staleTime: 0,
    })

  const findSaved = (
    list: EvidenceList,
    attempt: NonNullable<typeof pending>
  ): EvidenceItem | undefined =>
    list.items.find((item) => {
      if (attempt.knownIds.has(item.id) || item.context !== context) {
        return false
      }
      const { input } = attempt
      return input.kind === "FILE"
        ? item.kind === "FILE" &&
            attempt.sha256 !== null &&
            item.file?.sha256 === attempt.sha256
        : item.kind === input.kind && item.text === input.text
    })

  const confirm = async (
    attempt: NonNullable<typeof pending>,
    isAgain = false
  ) => {
    setState(
      isAgain
        ? { status: "unconfirmed", error: UNKNOWN_RESULT, isReading: true }
        : { status: "checking" }
    )
    try {
      const saved = findSaved(await readList(), attempt)
      if (saved) {
        setPending(null)
        setState({ status: "idle" })
        onSubmitted(saved.id, attempt.input.kind)
        return true
      }
      setState({ status: "failed", error: UNKNOWN_RESULT })
    } catch {
      setState({ status: "unconfirmed", error: UNKNOWN_RESULT })
    }
    return false
  }

  const submit = async (input: EvidenceInput): Promise<boolean> => {
    setState({ status: "sending", progress: input.kind === "FILE" ? 0 : null })
    const known = client.getQueryData<EvidenceList>(evidenceKey(orderId))
    const attempt = {
      input,
      knownIds: new Set(known?.items.map(({ id }) => id)),
      sha256: input.kind === "FILE" ? await sha256Of(input.file) : null,
    }
    setPending(attempt)

    try {
      const item =
        input.kind === "FILE"
          ? await uploadFile(orderId, context, input.file, (progress) =>
              setState({ status: "sending", progress })
            )
          : await submitText(orderId, context, input)
      setPending(null)
      setState({ status: "idle" })
      await client.invalidateQueries({ queryKey: evidenceKey(orderId) })
      onSubmitted(item.id, input.kind)
      return true
    } catch (error) {
      if (isUnknownResult(error)) return confirm(attempt)
      setPending(null)
      setState({
        status: "failed",
        error: describeEvidenceError(error),
        isStale:
          error instanceof HttpError && STALE_CODES.has(error.code ?? ""),
      })
      return false
    }
  }

  return {
    state,
    submit,
    /** After a lost answer whose list could not be read. */
    checkAgain: () =>
      pending ? confirm(pending, true) : Promise.resolve(false),
    /** Reads what the server allows now; this uploader may then disappear. */
    refresh: () => {
      setState({ status: "idle" })
      return client.invalidateQueries({ queryKey: evidenceKey(orderId) })
    },
    /**
     * Clears a finished attempt. It does not leave "unconfirmed": only a list read that settles the
     * lost answer does, or changing the kind or the file would allow a blind retry.
     */
    reset: () => {
      if (state.status === "unconfirmed") return
      setPending(null)
      setState({ status: "idle" })
    },
  }
}
