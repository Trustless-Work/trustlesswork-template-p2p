import { clientEnvSchema } from "../client-env-schema"

export class CavosEnv {
  /** Undefined until the app is registered in the Cavos dashboard. */
  get appId(): string | undefined {
    return clientEnvSchema.NEXT_PUBLIC_CAVOS_APP_ID
  }

  /** Changing it leaves every user with another, empty wallet (CV-7). */
  get appSalt(): string {
    return clientEnvSchema.NEXT_PUBLIC_CAVOS_APP_SALT
  }

  get environment(): "development" | "production" {
    return clientEnvSchema.NEXT_PUBLIC_CAVOS_ENVIRONMENT
  }
}
