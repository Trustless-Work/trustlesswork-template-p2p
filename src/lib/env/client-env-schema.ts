import { createEnv } from "@t3-oss/env-nextjs"
import { z } from "zod"

import { throwInvalidEnv } from "./validation-error"

export const clientEnvSchema = createEnv({
  client: {
    NEXT_PUBLIC_APP_URL: z.url({ protocol: /^https?$/ }),
    NEXT_PUBLIC_STELLAR_NETWORK: z.literal("testnet"),
    // Optional: a new clone starts without a Cavos account, only sign-in needs it.
    NEXT_PUBLIC_CAVOS_APP_ID: z.string().optional(),
    NEXT_PUBLIC_CAVOS_APP_SALT: z.string(),
    NEXT_PUBLIC_CAVOS_ENVIRONMENT: z.enum(["development", "production"]),
  },
  // Next.js inlines NEXT_PUBLIC_* only when each one is read by its full name.
  runtimeEnv: {
    NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL,
    NEXT_PUBLIC_STELLAR_NETWORK: process.env.NEXT_PUBLIC_STELLAR_NETWORK,
    NEXT_PUBLIC_CAVOS_APP_ID: process.env.NEXT_PUBLIC_CAVOS_APP_ID,
    NEXT_PUBLIC_CAVOS_APP_SALT: process.env.NEXT_PUBLIC_CAVOS_APP_SALT,
    NEXT_PUBLIC_CAVOS_ENVIRONMENT: process.env.NEXT_PUBLIC_CAVOS_ENVIRONMENT,
  },
  emptyStringAsUndefined: true,
  onValidationError: throwInvalidEnv,
})
