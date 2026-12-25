import {
  type EvidenceContext,
  type EvidenceKind,
  type EvidenceTextKind,
  MAX_FILE_BYTES,
  MAX_FILES,
  MAX_TEXTS,
  TEXT_LIMITS,
} from "@/domain/evidence"
import type { ErrorText } from "@/helpers/request-error.helper"
import { HttpError } from "@/lib/http"

export const CONTEXT_LABELS: Readonly<Record<EvidenceContext, string>> = {
  PAYMENT_RECEIPT: "Payment receipt",
  DISPUTE: "Dispute",
}

export const KIND_LABELS: Readonly<Record<EvidenceKind, string>> = {
  FILE: "File",
  BANK_REFERENCE: "Bank reference",
  NOTE: "Note",
}

const TEXT_NAMES: Readonly<Record<EvidenceTextKind, string>> = {
  BANK_REFERENCE: "bank references",
  NOTE: "notes",
}

/** How many texts of a kind are left, under the field (`OD-B18`). */
export function textsLeftText(kind: EvidenceTextKind, left: number): string {
  return `${left} of ${MAX_TEXTS} ${TEXT_NAMES[kind]} left`
}

/** Why a text kind is no longer offered: the limit is per order, in every context. */
export function textsFullText(kind: EvidenceTextKind): string {
  return `You already added ${MAX_TEXTS} ${TEXT_NAMES[kind]} to this order.`
}

export const TYPE_LABELS: Readonly<Record<string, string>> = {
  "image/jpeg": "JPEG",
  "image/png": "PNG",
  "image/webp": "WebP",
  "application/pdf": "PDF",
}

/** 1024-based, as the limit: `4 MB` is the cap of `MAX_FILE_BYTES`. */
export function sizeText(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, "")} MB`
}

export const LIMITS_TEXT = `JPEG, PNG, WebP or PDF · up to ${sizeText(MAX_FILE_BYTES)}`

const STATE_CHANGED: ErrorText = {
  title: "This order changed",
  description:
    "Evidence cannot be added in its current state, or the dispute was decided. Nothing was saved.",
}

const BY_CODE: Readonly<Record<string, ErrorText>> = {
  UNAUTHENTICATED: {
    title: "Your session ended",
    description: "Sign in again. Nothing was saved.",
  },
  ORDER_NOT_FOUND: {
    title: "This order is not available",
    description:
      "Only its buyer, its seller and the arbiter of a dispute can add or see evidence.",
  },
  EVIDENCE_NOT_ALLOWED: {
    title: "You cannot add this evidence",
    description: "Nothing was saved.",
  },
  ORDER_STATE_NOT_ALLOWED: STATE_CHANGED,
  EVIDENCE_LIMIT_REACHED: {
    title: "You already added the most files",
    description: `Each person can add ${MAX_FILES} files here. You can still add a reference or a note.`,
  },
  TEXT_LIMIT_REACHED: {
    title: "You already added the most of this kind",
    description: `Each person can add ${MAX_TEXTS} bank references and ${MAX_TEXTS} notes to an order. Nothing was saved.`,
  },
  FILE_TOO_LARGE: {
    title: "The file is too large",
    description: `Use a file of up to ${sizeText(MAX_FILE_BYTES)}. A photo or a screenshot of the page is usually smaller.`,
  },
  FILE_EMPTY: {
    title: "The file is empty",
    description: "Choose the file again; it has no content.",
  },
  FILE_TYPE_NOT_ALLOWED: {
    title: "This type of file is not accepted",
    description:
      "Use a JPEG, PNG, WebP or PDF file. iPhone photos in HEIC can be shared as JPEG.",
  },
  FILE_TYPE_MISMATCH: {
    title: "The file name does not match its content",
    description:
      "Its name or type says one kind of file and its content is another. Rename it or export it again.",
  },
  FILE_INCOMPLETE: {
    title: "The file is incomplete or damaged",
    description:
      "It ends before its end. Download or export it again and choose the new copy.",
  },
  FILE_MISSING: {
    title: "No file was sent",
    description: "Choose one file and send it again.",
  },
  UNSUPPORTED_BODY: {
    title: "The server did not accept this upload",
    description: "Reload the page and try again.",
  },
  UPLOAD_INTERRUPTED: {
    title: "The upload stopped",
    description:
      "The connection was cut before the file arrived. Nothing was saved; try again.",
  },
  VALIDATION_FAILED: {
    title: "The server did not accept this text",
    description: "Check that it is not empty and not longer than allowed.",
  },
  STORAGE_UNAVAILABLE: {
    title: "Files cannot be stored right now",
    description:
      "Nothing was saved. Try again in a few minutes; a reference or a note can still be sent.",
  },
}

export const UNKNOWN_RESULT: ErrorText = {
  title: "We could not confirm it was saved",
  description:
    "The connection was lost before the server answered. The list was read again: check it before you try again, because evidence cannot be deleted.",
}

/**
 * Whether the server may have saved it anyway: a lost connection or an unexpected server error. A
 * blind retry could add a permanent duplicate.
 */
export function isUnknownResult(error: unknown): boolean {
  if (!(error instanceof HttpError)) return true
  return (
    error.kind === "network" ||
    error.kind === "invalid_response" ||
    (error.kind === "server" && error.code !== "STORAGE_UNAVAILABLE")
  )
}

/** Plain words for every code of the contract, and for the checks done before sending. */
export function describeEvidenceError(error: unknown): ErrorText {
  if (isUnknownResult(error)) return UNKNOWN_RESULT
  const code = error instanceof HttpError ? error.code : undefined
  return (
    BY_CODE[code ?? ""] ?? {
      title: "The server did not accept it",
      description: "Nothing was saved. Reload the page and try again.",
    }
  )
}

export function describeProblem(code: string): ErrorText {
  return BY_CODE[code] ?? UNKNOWN_RESULT
}

export const textLimit = (kind: "BANK_REFERENCE" | "NOTE") =>
  TEXT_LIMITS[kind].max
