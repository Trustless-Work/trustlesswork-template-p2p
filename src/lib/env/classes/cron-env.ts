import { serverEnvSchema } from "../server-env-schema"

export class CronEnv {
  /** Secret. Undefined: the scheduler route refuses every call (OD-T05). */
  get secret(): string | undefined {
    return serverEnvSchema.CRON_SECRET
  }
}
