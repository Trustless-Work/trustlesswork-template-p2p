import { createEnv } from "@t3-oss/env-nextjs"
import { z } from "zod"

import { throwInvalidEnv } from "./validation-error"

export const serverEnvSchema = createEnv({
  server: {
    NODE_ENV: z.enum(["development", "test", "production"]),
  },
  runtimeEnv: {
    NODE_ENV: process.env.NODE_ENV,
  },
  emptyStringAsUndefined: true,
  onValidationError: throwInvalidEnv,
})
