import { createEnv } from "@t3-oss/env-nextjs"
import { z } from "zod"

import { isStellarAccountAddress } from "../../types/primitives"
import { throwInvalidEnv } from "./validation-error"

const stellarAddress = z.string().refine(isStellarAccountAddress, {
  message: "Must be a Stellar account address (G…)",
})

export const serverEnvSchema = createEnv({
  server: {
    // Optional: without it nobody is the arbiter.
    ARBITER_WALLET_ADDRESS: stellarAddress.optional(),
    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
    DATA_ENCRYPTION_KEY: z
      .base64()
      .refine((value) => Buffer.from(value, "base64").length === 32, {
        message: "Must be 32 bytes in base64: openssl rand -base64 32",
      }),
    ESCROW_ASSET_CODE: z.string().regex(/^[a-zA-Z0-9]{1,12}$/),
    ESCROW_ASSET_ISSUER: stellarAddress,
    // At most 99, with 2 decimals (TW-FEE-4, TW-API-7).
    PLATFORM_FEE_PERCENT: z
      .string()
      .regex(/^(0|[1-9]\d?)(\.\d{1,2})?$/)
      .refine((value) => Number(value) <= 99),
    NODE_ENV: z.enum(["development", "test", "production"]),
    // Private S3-compatible bucket for evidence (OD-T18).
    S3_ENDPOINT: z.url({ protocol: /^https?$/ }),
    S3_REGION: z.string().min(1),
    S3_BUCKET: z.string().regex(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/),
    S3_ACCESS_KEY_ID: z.string().min(1),
    S3_SECRET_ACCESS_KEY: z.string().min(1),
  },
  runtimeEnv: {
    ARBITER_WALLET_ADDRESS: process.env.ARBITER_WALLET_ADDRESS,
    DATABASE_URL: process.env.DATABASE_URL,
    DATA_ENCRYPTION_KEY: process.env.DATA_ENCRYPTION_KEY,
    ESCROW_ASSET_CODE: process.env.ESCROW_ASSET_CODE,
    ESCROW_ASSET_ISSUER: process.env.ESCROW_ASSET_ISSUER,
    PLATFORM_FEE_PERCENT: process.env.PLATFORM_FEE_PERCENT,
    NODE_ENV: process.env.NODE_ENV,
    S3_ENDPOINT: process.env.S3_ENDPOINT,
    S3_REGION: process.env.S3_REGION,
    S3_BUCKET: process.env.S3_BUCKET,
    S3_ACCESS_KEY_ID: process.env.S3_ACCESS_KEY_ID,
    S3_SECRET_ACCESS_KEY: process.env.S3_SECRET_ACCESS_KEY,
  },
  emptyStringAsUndefined: true,
  onValidationError: throwInvalidEnv,
})
