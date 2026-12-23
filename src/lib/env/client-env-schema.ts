import { createEnv } from "@t3-oss/env-nextjs"
import { z } from "zod"

import { throwInvalidEnv } from "./validation-error"

export const clientEnvSchema = createEnv({
  client: {
    NEXT_PUBLIC_APP_URL: z.url({ protocol: /^https?$/ }),
    NEXT_PUBLIC_STELLAR_NETWORK: z.literal("testnet"),
  },
  // Next.js inlines NEXT_PUBLIC_* only when each one is read by its full name.
  runtimeEnv: {
    NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL,
    NEXT_PUBLIC_STELLAR_NETWORK: process.env.NEXT_PUBLIC_STELLAR_NETWORK,
  },
  emptyStringAsUndefined: true,
  onValidationError: throwInvalidEnv,
})
