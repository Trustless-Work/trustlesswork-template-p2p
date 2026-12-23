import { createEnv } from "@t3-oss/env-nextjs"
import { z } from "zod"

import { throwInvalidEnv } from "./validation-error"

export const serverEnvSchema = createEnv({
  server: {
    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
    DATA_ENCRYPTION_KEY: z
      .base64()
      .refine((value) => Buffer.from(value, "base64").length === 32, {
        message: "Must be 32 bytes in base64: openssl rand -base64 32",
      }),
    NODE_ENV: z.enum(["development", "test", "production"]),
  },
  runtimeEnv: {
    DATABASE_URL: process.env.DATABASE_URL,
    DATA_ENCRYPTION_KEY: process.env.DATA_ENCRYPTION_KEY,
    NODE_ENV: process.env.NODE_ENV,
  },
  emptyStringAsUndefined: true,
  onValidationError: throwInvalidEnv,
})
