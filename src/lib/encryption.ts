import "server-only"

import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto"

import { serverEnv } from "@/lib/env/server"

const ALGORITHM = "aes-256-gcm"
const VERSION = "v1"
const IV_BYTES = 12
const TAG_BYTES = 16

/** Where the value lives. It can only be read back with the same context. */
export interface EncryptionContext {
  readonly table: string
  readonly field: string
  readonly ownerId: string
}

export class DecryptionError extends Error {
  constructor() {
    super("The value could not be decrypted")
    this.name = "DecryptionError"
  }
}

function toAdditionalData(context: EncryptionContext): Buffer {
  return Buffer.from(
    JSON.stringify([VERSION, context.table, context.field, context.ownerId])
  )
}

/** Returns `v1.<iv>.<tag>.<ciphertext>`, each part in base64url. */
export function encrypt(plaintext: string, context: EncryptionContext): string {
  const iv = randomBytes(IV_BYTES)
  const cipher = createCipheriv(ALGORITHM, serverEnv.encryption.dataKey, iv, {
    authTagLength: TAG_BYTES,
  })
  cipher.setAAD(toAdditionalData(context))
  const ciphertext = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ])

  return [
    VERSION,
    ...[iv, cipher.getAuthTag(), ciphertext].map((part) =>
      part.toString("base64url")
    ),
  ].join(".")
}

/** Throws `DecryptionError` if the value was altered, or the key or context differ. */
export function decrypt(value: string, context: EncryptionContext): string {
  const [version, iv, tag, ciphertext, ...rest] = value.split(".")

  if (
    version !== VERSION ||
    iv === undefined ||
    tag === undefined ||
    ciphertext === undefined ||
    rest.length > 0
  ) {
    throw new DecryptionError()
  }

  try {
    const decipher = createDecipheriv(
      ALGORITHM,
      serverEnv.encryption.dataKey,
      Buffer.from(iv, "base64url"),
      { authTagLength: TAG_BYTES }
    )
    decipher.setAAD(toAdditionalData(context))
    decipher.setAuthTag(Buffer.from(tag, "base64url"))

    return Buffer.concat([
      decipher.update(Buffer.from(ciphertext, "base64url")),
      decipher.final(),
    ]).toString("utf8")
  } catch {
    throw new DecryptionError()
  }
}
