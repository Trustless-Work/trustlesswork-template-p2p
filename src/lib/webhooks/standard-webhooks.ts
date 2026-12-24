import "server-only"

import { createHmac, timingSafeEqual } from "node:crypto"

/** Standard Webhooks, as Trustless Work applies it (TW-WH-4, TW-WH-5, research.md §1). */
export const TOLERANCE_SECONDS = 300

const SECRET_PREFIX = "whsec_"
const VERSION = "v1,"
const DIGEST_BYTES = 32

export interface SignedDelivery {
  /** `whsec_` + base64 key. */
  readonly secret: string
  /** `webhook-id` header. */
  readonly id: string
  /** `webhook-timestamp` header: Unix seconds. */
  readonly timestamp: string
  /** `webhook-signature` header: `v1,<base64>` items separated by spaces. */
  readonly signatures: string
  /** The exact bytes received, before any parsing. */
  readonly body: Uint8Array
  readonly nowSeconds: number
}

/** An integer number of seconds within 5 minutes of now. */
export function isFreshTimestamp(timestamp: string, nowSeconds: number) {
  if (!/^\d{1,12}$/.test(timestamp)) return false
  return Math.abs(nowSeconds - Number(timestamp)) <= TOLERANCE_SECONDS
}

/** The base64 HMAC-SHA256 of `{id}.{timestamp}.{body}`: what a `v1,` item carries. */
export function sign(
  secret: string,
  id: string,
  timestamp: string,
  body: Uint8Array
): Buffer {
  const key = Buffer.from(secret.slice(SECRET_PREFIX.length), "base64")
  return createHmac("sha256", key)
    .update(`${id}.${timestamp}.`)
    .update(body)
    .digest()
}

/**
 * True when the timestamp is fresh and any `v1,` item matches, compared in constant time.
 * During a rotation the delivery carries one item per secret (TW-WH-5); other versions are skipped.
 */
export function verifySignature(delivery: SignedDelivery): boolean {
  const { secret, id, timestamp, signatures, body, nowSeconds } = delivery
  if (!secret.startsWith(SECRET_PREFIX)) return false
  if (!isFreshTimestamp(timestamp, nowSeconds)) return false

  const expected = sign(secret, id, timestamp, body)
  return signatures
    .split(" ")
    .filter((item) => item.startsWith(VERSION))
    .some((item) => {
      const given = Buffer.from(item.slice(VERSION.length), "base64")
      // timingSafeEqual throws on different lengths; a bad item simply does not match.
      return given.length === DIGEST_BYTES && timingSafeEqual(given, expected)
    })
}
