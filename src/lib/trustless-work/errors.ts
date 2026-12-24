/**
 * - `rejected`: Trustless Work refused the request with a Problem Details 4xx; see `code`.
 * - `rate_limited`: 429, not processed (transport-level); see `retryAfterSeconds`.
 * - `timeout`: no answer within the time limit.
 * - `unavailable`: 5xx, network failure, or the adapter has no API key.
 * - `unexpected`: an answer of the wrong shape, success or error (G-12).
 */
export type EscrowServiceErrorKind =
  "rejected" | "rate_limited" | "timeout" | "unavailable" | "unexpected"

export type EscrowOperation =
  | "buildDeploy"
  | "buildFund"
  | "buildApproveAndRelease"
  | "sendTransaction"
  | "readEscrow"
  | "readEscrowDeposits"
  | "readOnChainEscrow"
  | "readOnChainBalance"

/** Our own code when the API key is not configured. */
export const NOT_CONFIGURED = "TRUSTLESS_WORK_NOT_CONFIGURED"

/**
 * Codes that `send-transaction` answers from its checks before the network (research §2):
 * the transaction was not relayed. Every other failure of a send may have landed.
 */
const REFUSED_BEFORE_NETWORK = new Set([
  "STELLAR_INVALID_SIGNED_XDR",
  "STELLAR_TX_UNPARSEABLE",
  "STELLAR_TX_FEE_BUMP_REJECTED",
  "STELLAR_TX_TOO_EARLY",
  "STELLAR_TX_BAD_AUTH",
  "STELLAR_TX_BAD_AUTH_EXTRA",
  "STELLAR_TX_INSUFFICIENT_FEE",
  "STELLAR_TX_INSUFFICIENT_BALANCE",
  "STELLAR_TX_NO_SOURCE_ACCOUNT",
])

interface EscrowServiceErrorDetails {
  readonly kind: EscrowServiceErrorKind
  readonly operation: EscrowOperation
  readonly status?: number | null
  readonly code?: string | null
  readonly traceId?: string | null
  readonly retryAfterSeconds?: number | null
  readonly cause?: unknown
}

/**
 * A failed call to Trustless Work. The message never repeats the upstream `detail`, which
 * can echo request data; branch on `kind` and `code` (TW-API-5) and log `traceId`.
 */
export class EscrowServiceError extends Error {
  readonly kind: EscrowServiceErrorKind
  readonly operation: EscrowOperation
  /** HTTP status, null when no answer arrived. */
  readonly status: number | null
  /** Stable Trustless Work code, null without a Problem Details body. */
  readonly code: string | null
  /** Support trace of Trustless Work. */
  readonly traceId: string | null
  /** Seconds from a `Retry-After` header; null when absent (the docs promise none). */
  readonly retryAfterSeconds: number | null
  /**
   * Only for `sendTransaction`: true when the transaction may have reached the network, so
   * its fate must be found by hash (research §2). False for every other operation.
   */
  readonly outcomeUnknown: boolean

  constructor(details: EscrowServiceErrorDetails) {
    const code = details.code ?? null
    super(
      `Trustless Work ${details.operation} failed: ${details.kind}` +
        (code ? ` (${code})` : ""),
      { cause: details.cause }
    )
    this.name = "EscrowServiceError"
    this.kind = details.kind
    this.operation = details.operation
    this.status = details.status ?? null
    this.code = code
    this.traceId = details.traceId ?? null
    this.retryAfterSeconds = details.retryAfterSeconds ?? null
    const notSent =
      details.kind === "rate_limited" ||
      code === NOT_CONFIGURED ||
      (details.kind === "rejected" &&
        code !== null &&
        (REFUSED_BEFORE_NETWORK.has(code) || code.startsWith("AUTH_")))
    this.outcomeUnknown = details.operation === "sendTransaction" && !notSent
  }
}

export function isEscrowServiceError(
  error: unknown
): error is EscrowServiceError {
  return error instanceof EscrowServiceError
}

/** `Retry-After` as seconds: delay-seconds or an HTTP date (RFC 9110 §10.2.3). */
export function parseRetryAfter(
  value: string | null,
  now: number = Date.now()
): number | null {
  if (value === null) return null
  const trimmed = value.trim()
  if (/^\d+$/.test(trimmed)) return Number(trimmed)

  // An HTTP date names its day and month; `Date.parse("-3")` would read a year.
  const date = /[A-Za-z]/.test(trimmed) ? Date.parse(trimmed) : Number.NaN
  if (Number.isNaN(date)) return null
  return Math.max(0, Math.ceil((date - now) / 1000))
}

const MESSAGE_BY_CODE: Readonly<Record<string, string>> = {
  ESCROW_RECEIVER_TRUSTLINE_MISSING:
    "The buyer's wallet can no longer receive USDC, so the escrow cannot be created.",
  ESCROW_INSUFFICIENT_FUNDS_FOR_FUNDING:
    "Your wallet does not hold enough USDC for this deposit.",
  TOKEN_BALANCE_INSUFFICIENT:
    "Your wallet does not hold enough USDC for this deposit.",
  STELLAR_TX_INSUFFICIENT_BALANCE:
    "Your wallet does not have enough XLM to pay the network fee.",
  STELLAR_TX_NO_SOURCE_ACCOUNT: "Your wallet is not active on Stellar yet.",
  STELLAR_TX_TOO_LATE:
    "This approval expired before it was sent. Prepare it again.",
  STELLAR_TX_BAD_AUTH: "The approval was not signed by the expected wallet.",
  [NOT_CONFIGURED]: "Escrows are not available on this platform yet.",
}

const MESSAGE_BY_KIND: Readonly<Record<EscrowServiceErrorKind, string>> = {
  rejected: "The escrow service refused this action.",
  rate_limited: "The escrow service is busy. Try again in a few seconds.",
  timeout: "The escrow service did not answer in time. Try again.",
  unavailable: "The escrow service is unavailable. Try again later.",
  unexpected: "The escrow service gave an answer we could not read.",
}

/** A safe message for people, chosen by `code`, else by `kind` (TW-API-5). */
export function escrowErrorMessage(error: EscrowServiceError): string {
  return (
    (error.code !== null ? MESSAGE_BY_CODE[error.code] : undefined) ??
    MESSAGE_BY_KIND[error.kind]
  )
}
