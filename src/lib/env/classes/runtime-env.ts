import { serverEnvSchema } from "../server-env-schema"

export class RuntimeEnv {
  get nodeEnv(): "development" | "test" | "production" {
    return serverEnvSchema.NODE_ENV
  }
}
