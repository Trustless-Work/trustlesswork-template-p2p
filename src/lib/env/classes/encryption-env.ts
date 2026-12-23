import { serverEnvSchema } from "../server-env-schema"

export class EncryptionEnv {
  /** 32 bytes. */
  get dataKey(): Buffer {
    return Buffer.from(serverEnvSchema.DATA_ENCRYPTION_KEY, "base64")
  }
}
