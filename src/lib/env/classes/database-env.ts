import { serverEnvSchema } from "../server-env-schema"

export class DatabaseEnv {
  get url(): string {
    return serverEnvSchema.DATABASE_URL
  }
}
