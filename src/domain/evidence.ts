// Evidence files: what is accepted and how it is named (docs/engineering/evidence.md §3).
// Pure and browser-safe: only Uint8Array and strings, so the uploader reuses it (#66).
import type { OrderRole, OrderState } from "./order"
import { INVISIBLE } from "./plain-text"

/** 4 MiB per file. */
export const MAX_FILE_BYTES = 4 * 1024 * 1024
/** Files per person, order and context. Texts have their own limit. */
export const MAX_FILES = 5
/**
 * Bank references, and notes, per person and order: 5 of each kind, whatever the context (`OD-B18`).
 * Rows already stored are never deleted, even above it.
 */
export const MAX_TEXTS = 5
/** `Evidence.fileName` is `VarChar(120)`: characters, as PostgreSQL counts them. */
export const MAX_FILE_NAME_LENGTH = 120

export const EVIDENCE_CONTEXTS = ["PAYMENT_RECEIPT", "DISPUTE"] as const
export type EvidenceContext = (typeof EVIDENCE_CONTEXTS)[number]

export const EVIDENCE_KINDS = ["FILE", "BANK_REFERENCE", "NOTE"] as const
export type EvidenceKind = (typeof EVIDENCE_KINDS)[number]
export type EvidenceTextKind = Exclude<EvidenceKind, "FILE">

/** Who can read the order: its parties, or the arbiter of a disputed one. */
export type EvidenceReader = OrderRole | "arbiter"

export type SubmitProblem = "EVIDENCE_NOT_ALLOWED" | "ORDER_STATE_NOT_ALLOWED"

interface SubmitRule {
  readonly submitters: readonly OrderRole[]
  readonly state: OrderState
  readonly kinds: readonly EvidenceKind[]
  /** The dispute of the order must exist and be undecided. */
  readonly needsOpenDispute: boolean
}

/** data-model.md "Who may submit": B-5 (`OD-B14`), B-8 and S-7 (`OD-B07`, BR-15). */
const SUBMIT_RULES: Readonly<Record<EvidenceContext, SubmitRule>> = {
  PAYMENT_RECEIPT: {
    submitters: ["buyer"],
    state: "IN_CUSTODY",
    kinds: ["FILE", "BANK_REFERENCE"],
    needsOpenDispute: false,
  },
  DISPUTE: {
    submitters: ["buyer", "seller"],
    state: "IN_DISPUTE",
    kinds: ["FILE", "BANK_REFERENCE", "NOTE"],
    needsOpenDispute: true,
  },
}

export const TEXT_LIMITS: Readonly<
  Record<EvidenceTextKind, { readonly min: number; readonly max: number }>
> = {
  BANK_REFERENCE: { min: 1, max: 120 },
  NOTE: { min: 1, max: 1000 },
}

/** Why this reader cannot submit in this context now, or null. The arbiter never submits (A-1). */
export function findSubmitProblem({
  context,
  reader,
  state,
  disputeOpen,
}: {
  readonly context: EvidenceContext
  readonly reader: EvidenceReader
  readonly state: OrderState
  /** A dispute of the order exists and has no decision. */
  readonly disputeOpen: boolean
}): SubmitProblem | null {
  const rule = SUBMIT_RULES[context]
  if (reader === "arbiter" || !rule.submitters.includes(reader)) {
    return "EVIDENCE_NOT_ALLOWED"
  }
  if (state !== rule.state || (rule.needsOpenDispute && !disputeOpen)) {
    return "ORDER_STATE_NOT_ALLOWED"
  }
  return null
}

export function kindsFor(context: EvidenceContext): readonly EvidenceKind[] {
  return SUBMIT_RULES[context].kinds
}

/** Files a person can still add, given those already submitted in the context. */
export function filesLeft(submitted: number): number {
  return Math.max(0, MAX_FILES - submitted)
}

/** Texts of one kind a person can still add to the order, given those already submitted. */
export function textsLeft(submitted: number): number {
  return Math.max(0, MAX_TEXTS - submitted)
}

export const EVIDENCE_FILE_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
] as const
export type EvidenceFileType = (typeof EVIDENCE_FILE_TYPES)[number]

export const FILE_PROBLEMS = [
  "FILE_EMPTY",
  "FILE_TYPE_NOT_ALLOWED",
  "FILE_TYPE_MISMATCH",
  "FILE_INCOMPLETE",
] as const
export type FileProblem = (typeof FILE_PROBLEMS)[number]

/** The first one is the one added to a name without extension. */
const EXTENSIONS: Readonly<Record<EvidenceFileType, readonly string[]>> = {
  "image/jpeg": ["jpg", "jpeg", "jpe", "jfif"],
  "image/png": ["png"],
  "image/webp": ["webp"],
  "application/pdf": ["pdf"],
}

/** Declared types that mean "unknown": the content decides. */
const UNKNOWN_DECLARED_TYPES = ["", "application/octet-stream"]
const DECLARED_ALIASES: Readonly<Record<string, EvidenceFileType>> = {
  "image/jpg": "image/jpeg",
  "image/pjpeg": "image/jpeg",
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
/** Length 0, `IEND`, its CRC. */
const PNG_END = [0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]
const PDF_SIGNATURE = [0x25, 0x50, 0x44, 0x46, 0x2d] // %PDF-
const PDF_END = [0x25, 0x25, 0x45, 0x4f, 0x46] // %%EOF
const PDF_END_WINDOW = 1024
const RIFF = [0x52, 0x49, 0x46, 0x46]
const WEBP = [0x57, 0x45, 0x42, 0x50]

function startsWith(bytes: Uint8Array, prefix: readonly number[], at = 0) {
  if (bytes.length < at + prefix.length) return false
  return prefix.every((byte, i) => bytes[at + i] === byte)
}

function endsWith(bytes: Uint8Array, suffix: readonly number[]): boolean {
  return startsWith(bytes, suffix, bytes.length - suffix.length)
}

/** The type of the content, read from its first bytes, or null when it is not one of the four. */
export function detectFileType(bytes: Uint8Array): EvidenceFileType | null {
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg"
  if (startsWith(bytes, PNG_SIGNATURE)) return "image/png"
  if (startsWith(bytes, RIFF) && startsWith(bytes, WEBP, 8)) return "image/webp"
  if (startsWith(bytes, PDF_SIGNATURE)) return "application/pdf"
  return null
}

const isRestart = (marker: number) => marker >= 0xd0 && marker <= 0xd7

/**
 * Walks the marker segments, skipping each one whole by its length (so the end marker of the
 * thumbnail inside APP1 is never seen), through every scan, until the end of image. Bytes after it
 * are accepted: phone cameras append trailers and motion photos a video. Every step moves forward,
 * so it is linear, and it never reads past the end.
 */
function isCompleteJpeg(bytes: Uint8Array): boolean {
  const end = bytes.length
  let at = 2 // after FF D8
  let scanned = false

  while (at < end) {
    if (bytes[at] !== 0xff) return false
    while (at < end && bytes[at] === 0xff) at++ // fill bytes
    if (at >= end) return false
    const marker = bytes[at]
    at++

    if (marker === 0xd9) return scanned
    if (marker === 0x01 || isRestart(marker)) continue // no length
    if (marker === 0x00 || marker === 0xd8) return false
    if (at + 2 > end) return false

    const length = (bytes[at] << 8) | bytes[at + 1]
    if (length < 2) return false
    at += length
    if (at > end) return false
    if (marker !== 0xda) continue

    // Entropy-coded data: FF 00 is a stuffed byte, FF D0–D7 a restart, FF FF a fill byte.
    for (;;) {
      at = bytes.indexOf(0xff, at)
      if (at === -1 || at + 1 >= end) return false
      const next = bytes[at + 1]
      if (next === 0x00 || isRestart(next)) at += 2
      else if (next === 0xff) at += 1
      else break
    }
    scanned = true
  }
  return false
}

function isCompletePdf(bytes: Uint8Array): boolean {
  const from = Math.max(0, bytes.length - PDF_END_WINDOW)
  for (let at = bytes.length - PDF_END.length; at >= from; at--) {
    if (startsWith(bytes, PDF_END, at)) return true
  }
  return false
}

function isCompleteWebp(bytes: Uint8Array): boolean {
  if (bytes.length < 12) return false
  const size =
    (bytes[4] | (bytes[5] << 8) | (bytes[6] << 16) | (bytes[7] << 24)) >>> 0
  return size + 8 === bytes.length
}

const IS_COMPLETE: Readonly<
  Record<EvidenceFileType, (bytes: Uint8Array) => boolean>
> = {
  "image/jpeg": isCompleteJpeg,
  "image/png": (bytes) =>
    bytes.length >= PNG_SIGNATURE.length + PNG_END.length &&
    endsWith(bytes, PNG_END),
  "image/webp": isCompleteWebp,
  "application/pdf": isCompletePdf,
}

const INVISIBLE_ALL = new RegExp(INVISIBLE.source, "gu")

/** Last path segment, without invisible or direction characters, on one line. */
function visibleName(name: string): string {
  const lastSegment = name.normalize("NFC").split(/[/\\]/).at(-1) ?? ""
  return lastSegment.replace(INVISIBLE_ALL, "").replace(/\s+/g, " ").trim()
}

/** The extension of a name, lowercase, or null. Digits only (`IMG.2024.12`) is not an extension. */
function extensionOf(name: string): string | null {
  const match = /\.([a-z0-9]{1,5})$/i.exec(name.trim())
  if (!match || !/[a-z]/i.test(match[1])) return null
  return match[1].toLowerCase()
}

function namesAnotherType(
  type: EvidenceFileType,
  name: string,
  declaredType: string
): boolean {
  // The name as it will be shown: an invisible character must not hide an extension.
  const extension = extensionOf(visibleName(name))
  if (extension !== null && !EXTENSIONS[type].includes(extension)) return true

  const declared = declaredType.trim().toLowerCase()
  if (UNKNOWN_DECLARED_TYPES.includes(declared)) return false
  return (DECLARED_ALIASES[declared] ?? declared) !== type
}

/**
 * Why the file is refused, or null. The content decides the type (FR-004); a name or declared type
 * that names another one is refused (FR-005); a missing end is refused (FR-006). The size limit is
 * applied before, while the body arrives.
 */
export function findFileProblem(
  bytes: Uint8Array,
  name: string,
  declaredType: string
): FileProblem | null {
  if (bytes.length === 0) return "FILE_EMPTY"
  const type = detectFileType(bytes)
  if (!type) return "FILE_TYPE_NOT_ALLOWED"
  if (namesAnotherType(type, name, declaredType)) return "FILE_TYPE_MISMATCH"
  return IS_COMPLETE[type](bytes) ? null : "FILE_INCOMPLETE"
}

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" })

/** Cuts to at most `max` characters without splitting a character or a grapheme. */
function cutTo(text: string, max: number): string {
  let result = ""
  let length = 0
  for (const { segment } of graphemes.segment(text)) {
    const size = [...segment].length
    if (length + size > max) break
    result += segment
    length += size
  }
  return result
}

/**
 * The name to show and to download, for a file whose type was already checked: last path segment,
 * no invisible or direction characters, one line, at most 120 characters with its extension kept.
 * A name without extension gets the one of its type.
 */
export function cleanFileName(name: string, type: EvidenceFileType): string {
  const visible = visibleName(name)
  const found = extensionOf(visible)
  const extension = found ?? EXTENSIONS[type][0]
  const base = (
    found ? visible.slice(0, -(found.length + 1)) : visible
  ).replace(/^[\s.]+|[\s.]+$/g, "")

  const kept = cutTo(base, MAX_FILE_NAME_LENGTH - extension.length - 1)
  return `${kept.trimEnd() || "file"}.${extension}`
}
