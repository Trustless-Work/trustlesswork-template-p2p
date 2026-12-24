import { serverEnvSchema } from "../server-env-schema"

export class WebhooksEnv {
  /** Secret (`whsec_…`). Undefined until an endpoint is registered in the Backoffice (TW-WH-2). */
  get secret(): string | undefined {
    return serverEnvSchema.TRUSTLESS_WORK_WEBHOOK_SECRET
  }
}
