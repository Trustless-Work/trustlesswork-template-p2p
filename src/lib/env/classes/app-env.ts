import { clientEnvSchema } from "../client-env-schema"

export class AppEnv {
  get url(): string {
    return clientEnvSchema.NEXT_PUBLIC_APP_URL
  }
}
