import "server-only"

import { Keypair, StrKey } from "@stellar/stellar-sdk"

import type { StellarAccountAddress } from "@/types"

const PREFIX = "Cavos Signed Message:\n"

/** Format and checksum. */
export function isValidAccountAddress(
  value: string
): value is StellarAccountAddress {
  return StrKey.isValidEd25519PublicKey(value)
}

/** The bytes a Cavos wallet signs for a text (CV-12). */
function toSignedBytes(message: string): Buffer {
  const length = Buffer.byteLength(message)
  return Buffer.from(`${PREFIX}${length}\n${message}`)
}

export function isWalletSignature(
  address: string,
  message: string,
  signature: Buffer
): boolean {
  return Keypair.fromPublicKey(address).verify(
    toSignedBytes(message),
    signature
  )
}
