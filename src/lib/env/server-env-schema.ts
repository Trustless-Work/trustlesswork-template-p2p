import { Keypair, StrKey } from "@stellar/stellar-sdk"
import { createEnv } from "@t3-oss/env-nextjs"
import { z } from "zod"

import { isStellarAccountAddress } from "../../types/primitives"
import { throwInvalidEnv } from "./validation-error"

const stellarAddress = z.string().refine(isStellarAccountAddress, {
  message: "Must be a Stellar account address (G…)",
})
const stellarSecretKey = z.string().refine(StrKey.isValidEd25519SecretSeed, {
  message: "Must be a Stellar secret key (S…)",
})

/** Set together or not at all: without them the app runs, and deposits are off. */
const ESCROW_SETTINGS = [
  "TRUSTLESS_WORK_API_KEY",
  "PLATFORM_WALLET_SECRET_KEY",
  "SETTLEMENT_RESOLVER_SECRET_KEY",
  "ESCROW_ADMIN_ADDRESS",
] as const

type Settings = Partial<Record<string, string>>

const WEBHOOK_SECRET_PREFIX = "whsec_"

/** Standard Webhooks: `whsec_` + base64 of 24 to 64 random bytes (TW-WH-2). */
function isWebhookSecret(value: string): boolean {
  const key = value.slice(WEBHOOK_SECRET_PREFIX.length)
  if (!value.startsWith(WEBHOOK_SECRET_PREFIX)) return false
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(key) || key.length % 4 !== 0) return false
  const bytes = Buffer.from(key, "base64").length
  return bytes >= 24 && bytes <= 64
}

/** The escrow settings are all set or none, and the four platform wallets differ (TW-ROLE-1, TW-ROLE-2). */
function checkEscrowSettings(env: Settings, ctx: z.RefinementCtx): void {
  if (ESCROW_SETTINGS.every((name) => env[name] === undefined)) return

  // The arbiter alone keeps working as before; with escrow it joins the group.
  const missing = [...ESCROW_SETTINGS, "ARBITER_WALLET_ADDRESS"].filter(
    (name) => env[name] === undefined
  )
  for (const name of missing) {
    ctx.addIssue({
      code: "custom",
      path: [name],
      message: "Required: the escrow settings go all together or none",
    })
  }

  const platform = env.PLATFORM_WALLET_SECRET_KEY
  const resolver = env.SETTLEMENT_RESOLVER_SECRET_KEY
  const admin = env.ESCROW_ADMIN_ADDRESS
  const arbiter = env.ARBITER_WALLET_ADDRESS
  if (missing.length > 0 || !platform || !resolver || !admin || !arbiter) return
  // Zod still runs this after an invalid key, which has its own message.
  if (![platform, resolver].every(StrKey.isValidEd25519SecretSeed)) return

  const wallets: [name: string, address: string][] = [
    ["PLATFORM_WALLET_SECRET_KEY", Keypair.fromSecret(platform).publicKey()],
    [
      "SETTLEMENT_RESOLVER_SECRET_KEY",
      Keypair.fromSecret(resolver).publicKey(),
    ],
    ["ESCROW_ADMIN_ADDRESS", admin],
    ["ARBITER_WALLET_ADDRESS", arbiter],
  ]
  wallets.forEach(([name, address], index) => {
    const same = wallets.find(([, other], before) => {
      return before < index && other === address
    })
    if (same) {
      ctx.addIssue({
        code: "custom",
        path: [name],
        message: `Same wallet as ${same[0]}: the platform wallets must all differ`,
      })
    }
  })
}

export const serverEnvSchema = createEnv({
  server: {
    // Optional: without it nobody is the arbiter.
    ARBITER_WALLET_ADDRESS: stellarAddress.optional(),
    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
    // Checksum too: a typo would lock the admin role of every escrow.
    ESCROW_ADMIN_ADDRESS: stellarAddress
      .refine(StrKey.isValidEd25519PublicKey, {
        message: "Must be a valid Stellar account address (G…)",
      })
      .optional(),
    DATA_ENCRYPTION_KEY: z
      .base64()
      .refine((value) => Buffer.from(value, "base64").length === 32, {
        message: "Must be 32 bytes in base64: openssl rand -base64 32",
      }),
    ESCROW_ASSET_CODE: z.string().regex(/^[a-zA-Z0-9]{1,12}$/),
    ESCROW_ASSET_ISSUER: stellarAddress,
    // A whole percent from 0 to 99: the deploy refuses decimals (TW-API-7) and more than 99 (TW-FEE-4).
    PLATFORM_FEE_PERCENT: z.string().regex(/^(0|[1-9]\d?)$/, {
      message: "Must be a whole percent from 0 to 99, e.g. 1",
    }),
    // Optional: without it the scheduler route refuses every call (OD-T05).
    CRON_SECRET: z
      .string()
      .min(32, {
        message: "Must be at least 32 characters: openssl rand -hex 32",
      })
      .optional(),
    PLATFORM_WALLET_SECRET_KEY: stellarSecretKey.optional(),
    SETTLEMENT_RESOLVER_SECRET_KEY: stellarSecretKey.optional(),
    NODE_ENV: z.enum(["development", "test", "production"]),
    // Private S3-compatible bucket for evidence (OD-T18).
    S3_ENDPOINT: z.url({ protocol: /^https?$/ }),
    S3_REGION: z.string().min(1),
    S3_BUCKET: z.string().regex(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/),
    S3_ACCESS_KEY_ID: z.string().min(1),
    S3_SECRET_ACCESS_KEY: z.string().min(1),
    TRUSTLESS_WORK_API_URL: z
      .url({ protocol: /^https$/ })
      .default("https://beta.api.trustlesswork.com"),
    // Optional: without it the webhook receiver answers 503 (TW-WH-2).
    TRUSTLESS_WORK_WEBHOOK_SECRET: z
      .string()
      .refine(isWebhookSecret, {
        message:
          "Must be whsec_ + base64 of 24 to 64 bytes, as the Backoffice shows it",
      })
      .optional(),
    // Optional: without it no escrow can be built (TW-API-1).
    TRUSTLESS_WORK_API_KEY: z
      .string()
      .regex(/^[^.\s]+\.[^.\s]+$/, { message: "Must be <id>.<secret>" })
      .optional(),
  },
  runtimeEnv: {
    ARBITER_WALLET_ADDRESS: process.env.ARBITER_WALLET_ADDRESS,
    DATABASE_URL: process.env.DATABASE_URL,
    ESCROW_ADMIN_ADDRESS: process.env.ESCROW_ADMIN_ADDRESS,
    DATA_ENCRYPTION_KEY: process.env.DATA_ENCRYPTION_KEY,
    ESCROW_ASSET_CODE: process.env.ESCROW_ASSET_CODE,
    ESCROW_ASSET_ISSUER: process.env.ESCROW_ASSET_ISSUER,
    PLATFORM_FEE_PERCENT: process.env.PLATFORM_FEE_PERCENT,
    CRON_SECRET: process.env.CRON_SECRET,
    PLATFORM_WALLET_SECRET_KEY: process.env.PLATFORM_WALLET_SECRET_KEY,
    SETTLEMENT_RESOLVER_SECRET_KEY: process.env.SETTLEMENT_RESOLVER_SECRET_KEY,
    NODE_ENV: process.env.NODE_ENV,
    S3_ENDPOINT: process.env.S3_ENDPOINT,
    S3_REGION: process.env.S3_REGION,
    S3_BUCKET: process.env.S3_BUCKET,
    S3_ACCESS_KEY_ID: process.env.S3_ACCESS_KEY_ID,
    S3_SECRET_ACCESS_KEY: process.env.S3_SECRET_ACCESS_KEY,
    TRUSTLESS_WORK_API_URL: process.env.TRUSTLESS_WORK_API_URL,
    TRUSTLESS_WORK_API_KEY: process.env.TRUSTLESS_WORK_API_KEY,
    TRUSTLESS_WORK_WEBHOOK_SECRET: process.env.TRUSTLESS_WORK_WEBHOOK_SECRET,
  },
  createFinalSchema: (shape) =>
    z.object(shape).superRefine(checkEscrowSettings),
  emptyStringAsUndefined: true,
  onValidationError: throwInvalidEnv,
})
