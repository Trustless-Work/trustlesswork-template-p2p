import { z } from "zod"

/** Every type of `docs/platforms/trustless-work.md` §7. Anything else is stored and ignored (TW-WH-8). */
export const KNOWN_EVENT_TYPES = [
  "escrow.initialized",
  "escrow.funded",
  "escrow.deposited",
  "escrow.updated",
  "escrow.milestone_status_changed",
  "escrow.milestone_approved",
  "escrow.milestones_managed",
  "escrow.released",
  "escrow.disputed",
  "escrow.dispute_resolved",
  "escrow.withdrawn",
  "escrow.ttl_extended",
] as const

/** Column limits of `WebhookEvent`: a value past them would make the insert fail. */
const ID_MAX = 80
const TYPE_MAX = 64
const NETWORK_MAX = 16
const CONTRACT_MAX = 56
const INT32_MAX = BigInt(2_147_483_647)
const INT64_MAX = BigInt("9223372036854775807")

const isoDateTime = z.iso.datetime({ offset: true })

export type IgnoredShape = "UNKNOWN_TYPE" | "UNEXPECTED_SHAPE" | "ID_MISMATCH"

/** What the inbox stores: the envelope fields only, never the body or `data.escrow` (OD-T20). */
export interface InboxRow {
  readonly id: string
  readonly type: string
  readonly network: string
  readonly contractId: string | null
  readonly txHash: string | null
  readonly ledgerSeq: bigint | null
  readonly txIndex: number | null
  readonly eventIndex: number | null
  readonly occurredAt: Date
  /** Set when the shape alone decides that the event needs no processing. */
  readonly ignored: IgnoredShape | null
}

export interface InboxEntry {
  readonly row: InboxRow
  /** Names (never values) of secondary fields that were converted or dropped, for a warning. */
  readonly oddFields: readonly string[]
}

export interface SignedHeaders {
  /** `webhook-id`: signed, so it is the key even when the body says otherwise. */
  readonly id: string
  /** `webhook-timestamp`, Unix seconds, already checked to be fresh. */
  readonly timestamp: string
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

/** Text that fits its column. PostgreSQL refuses the NUL character in text. */
const textUpTo = (value: unknown, max: number): string | null =>
  typeof value === "string" &&
  value.length > 0 &&
  value.length <= max &&
  !value.includes("\u0000")
    ? value
    : null

/** A whole number from 0 to `max`, given as a number or as a numeric string (the REST API's form). */
function wholeUpTo(value: unknown, max: bigint): bigint | null {
  let whole: bigint
  if (typeof value === "number" && Number.isSafeInteger(value)) {
    whole = BigInt(value)
  } else if (typeof value === "string" && /^\d{1,19}$/.test(value)) {
    whole = BigInt(value)
  } else {
    return null
  }
  return whole >= BigInt(0) && whole <= max ? whole : null
}

const isKnownType = (type: string) =>
  (KNOWN_EVENT_TYPES as readonly string[]).includes(type)

/**
 * The row of an authentic delivery whose body is a JSON object. Always storable, so an authentic
 * event is answered 2xx and still deduplicated (research.md §1). Null only when the signed id does
 * not fit its column.
 *
 * Processing needs only `type`, `network` and `contractId`: without a usable one the event is
 * `UNEXPECTED_SHAPE`. The secondary fields never decide anything. A numeric string is converted,
 * and anything else out of shape or past its column is stored as null and named in `oddFields`.
 */
export function inboxRowOf(
  headers: SignedHeaders,
  body: Record<string, unknown>
): InboxEntry | null {
  if (textUpTo(headers.id, ID_MAX) === null) return null
  const data = isRecord(body.data) ? body.data : {}
  const oddFields: string[] = []

  const type = textUpTo(body.type, TYPE_MAX)
  const network = textUpTo(data.network, NETWORK_MAX)
  const contractId = textUpTo(data.contractId, CONTRACT_MAX)

  const whole = (name: string, max: bigint): bigint | null => {
    const value = data[name]
    const parsed = wholeUpTo(value, max)
    if (parsed === null || typeof value !== "number") oddFields.push(name)
    return parsed
  }
  const ledgerSeq = whole("ledgerSeq", INT64_MAX)
  const txIndex = whole("txIndex", INT32_MAX)
  const eventIndex = whole("eventIndex", INT32_MAX)

  let txHash: string | null = null
  if (
    typeof data.txHash === "string" &&
    /^[0-9a-fA-F]{64}$/.test(data.txHash)
  ) {
    txHash = data.txHash.toLowerCase()
    if (txHash !== data.txHash) oddFields.push("txHash")
  } else if (data.txHash !== null) {
    oddFields.push("txHash")
  }

  const timestamp = isoDateTime.safeParse(body.timestamp)
  if (!timestamp.success) oddFields.push("timestamp")
  const occurredAt = timestamp.success
    ? new Date(timestamp.data)
    : new Date(Number(headers.timestamp) * 1000)

  if (typeof body.id !== "string") oddFields.push("id")

  const ignored: IgnoredShape | null =
    type === null || network === null || contractId === null
      ? "UNEXPECTED_SHAPE"
      : typeof body.id === "string" && body.id !== headers.id
        ? "ID_MISMATCH"
        : isKnownType(type)
          ? null
          : "UNKNOWN_TYPE"

  return {
    row: {
      id: headers.id,
      type: type ?? "unknown",
      network: network ?? "unknown",
      contractId,
      txHash,
      ledgerSeq,
      txIndex: txIndex === null ? null : Number(txIndex),
      eventIndex: eventIndex === null ? null : Number(eventIndex),
      occurredAt,
      ignored,
    },
    oddFields,
  }
}
