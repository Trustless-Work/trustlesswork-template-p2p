import { serverEnvSchema } from "../server-env-schema"

export class TrustlessWorkEnv {
  /** Core API v2; the beta host unless configured. */
  get apiUrl(): string {
    return serverEnvSchema.TRUSTLESS_WORK_API_URL
  }

  /** Secret. Undefined until the platform has a key from the Backoffice. */
  get apiKey(): string | undefined {
    return serverEnvSchema.TRUSTLESS_WORK_API_KEY
  }
}
