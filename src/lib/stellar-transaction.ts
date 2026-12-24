import {
  FeeBumpTransaction,
  Keypair,
  Networks,
  type Transaction,
  TransactionBuilder,
} from "@stellar/stellar-sdk"

export type XdrProblem =
  | "UNPARSABLE"
  | "FEE_BUMP"
  | "HASH_MISMATCH"
  | "SOURCE_MISMATCH"
  | "NOT_SIGNED"
  | "EXPIRED"

export interface ReadTransaction {
  readonly txHash: string
  readonly source: string
  /** The last moment the network accepts it: `timeBounds.maxTime`. */
  readonly expiresAt: Date
}

export interface ExpectedTransaction {
  /** The hash stored at build time. */
  readonly txHash: string
  readonly signerAddress: string
}

type Parsed =
  { readonly transaction: Transaction } | { readonly problem: XdrProblem }

function parse(xdr: string): Parsed {
  let envelope: Transaction | FeeBumpTransaction
  try {
    envelope = TransactionBuilder.fromXDR(xdr, Networks.TESTNET)
  } catch {
    return { problem: "UNPARSABLE" }
  }
  if (envelope instanceof FeeBumpTransaction) return { problem: "FEE_BUMP" }
  // Without an upper time bound the network could take it at any time: never expirable.
  if (!envelope.timeBounds || envelope.timeBounds.maxTime === "0") {
    return { problem: "UNPARSABLE" }
  }
  return { transaction: envelope }
}

function readOf(transaction: Transaction): ReadTransaction {
  return {
    txHash: transaction.hash().toString("hex"),
    source: transaction.source,
    expiresAt: new Date(Number(transaction.timeBounds?.maxTime) * 1000),
  }
}

/** Hash, source and expiry of a transaction built by Trustless Work, or null when it cannot be one. */
export function readBuiltXdr(xdr: string): ReadTransaction | null {
  const parsed = parse(xdr)
  return "problem" in parsed ? null : readOf(parsed.transaction)
}

/**
 * Checks a signed XDR against what was built (research §2): everything is recomputed here, the
 * client is trusted for nothing. `now` only refuses to relay; it never ends a transaction.
 */
export function inspectSignedXdr(
  xdr: string,
  expected: ExpectedTransaction,
  now: Date
): ReadTransaction | { readonly problem: XdrProblem } {
  const parsed = parse(xdr)
  if ("problem" in parsed) return parsed
  const { transaction } = parsed
  const read = readOf(transaction)

  if (read.txHash !== expected.txHash) return { problem: "HASH_MISMATCH" }
  if (read.source !== expected.signerAddress) {
    return { problem: "SOURCE_MISMATCH" }
  }

  const signer = Keypair.fromPublicKey(expected.signerAddress)
  const hash = transaction.hash()
  const isSigned = transaction.signatures.some(
    (signature) =>
      signature.hint().equals(signer.signatureHint()) &&
      signer.verify(hash, signature.signature())
  )
  if (!isSigned) return { problem: "NOT_SIGNED" }

  if (now.getTime() >= read.expiresAt.getTime()) return { problem: "EXPIRED" }
  return read
}

/** What one read of the network says about a hash (`findTransaction`). */
export type NetworkSighting =
  | {
      readonly source: "rpc"
      readonly status: "SUCCESS" | "FAILED" | "NOT_FOUND"
      readonly ledger: number | null
      /** Close time of its ledger, when found. */
      readonly closedAt: Date | null
      readonly latestLedgerCloseTime: Date
      readonly oldestLedgerCloseTime: Date
    }
  | {
      /** Outside the retention of Stellar RPC. Horizon keeps the full history. */
      readonly source: "horizon"
      readonly found: {
        readonly successful: boolean
        readonly ledger: number
        readonly closedAt: Date
      } | null
      readonly latestLedgerCloseTime: Date
    }

export type TransactionFate =
  | {
      readonly fate: "landed"
      readonly ledger: number
      readonly closedAt: Date
    }
  | { readonly fate: "failed"; readonly ledger: number | null }
  | { readonly fate: "expired" }
  | { readonly fate: "pending" }

interface Window {
  /** `timeBounds.maxTime`. */
  readonly expiresAt: Date
  /** When it could first have reached the network: `submittedAt`, else `builtAt`. */
  readonly since: Date
}

/**
 * Research §2. Expired only when the same answer shows a ledger closed after `maxTime` and a
 * window that covers every ledger where it could have landed. Our clock never decides.
 */
export function resolveFate(
  sighting: NetworkSighting,
  { expiresAt, since }: Window
): TransactionFate {
  const isPastExpiry =
    sighting.latestLedgerCloseTime.getTime() > expiresAt.getTime()

  if (sighting.source === "horizon") {
    const { found } = sighting
    if (found) {
      return found.successful
        ? { fate: "landed", ledger: found.ledger, closedAt: found.closedAt }
        : { fate: "failed", ledger: found.ledger }
    }
    return isPastExpiry ? { fate: "expired" } : { fate: "pending" }
  }

  const { status, ledger, closedAt } = sighting
  if (status === "SUCCESS" && ledger !== null && closedAt !== null) {
    return { fate: "landed", ledger, closedAt }
  }
  if (status === "FAILED") return { fate: "failed", ledger }
  const coversWindow =
    sighting.oldestLedgerCloseTime.getTime() <= since.getTime()
  return status === "NOT_FOUND" && isPastExpiry && coversWindow
    ? { fate: "expired" }
    : { fate: "pending" }
}
