import { z } from "zod"

export const horizonAccountSchema = z.object({
  balances: z.array(
    z.object({
      asset_type: z.string(),
      asset_code: z.string().optional(),
      asset_issuer: z.string().optional(),
      balance: z.string(),
    })
  ),
})

export const friendbotResponseSchema = z.object({ hash: z.string() })

const unixSeconds = z
  .string()
  .regex(/^\d+$/)
  .transform((value) => new Date(Number(value) * 1000))

/** Stellar RPC `getTransaction` (JSON-RPC 2.0). Only the fields the fate needs. */
export const rpcGetTransactionSchema = z.object({
  result: z.object({
    status: z.enum(["SUCCESS", "FAILED", "NOT_FOUND"]),
    ledger: z.number().int().nonnegative().optional(),
    createdAt: unixSeconds.optional(),
    latestLedgerCloseTime: unixSeconds,
    oldestLedgerCloseTime: unixSeconds,
    /** The envelope as sent, and its place in the ledger (1 = applied first): `readLandedInvocation`. */
    envelopeXdr: z.string().min(1).optional(),
    applicationOrder: z.number().int().nonnegative().optional(),
  }),
})

/** Horizon root: the newest ledger it has ingested. */
export const horizonRootSchema = z.object({
  history_latest_ledger_closed_at: z.iso
    .datetime()
    .transform((value) => new Date(value)),
})

export const horizonTransactionSchema = z.object({
  successful: z.boolean(),
  ledger: z.number().int().positive(),
  created_at: z.iso.datetime().transform((value) => new Date(value)),
})

/**
 * A landed transaction past the RPC window: its envelope and `paging_token`, the TOID whose bits
 * 12–31 are its application order in the ledger (SEP-35).
 */
export const horizonLandedTransactionSchema = horizonTransactionSchema.extend({
  envelope_xdr: z.string().min(1),
  paging_token: z.string().regex(/^\d+$/),
})

/** Who submitted a transaction (`/transactions/{hash}`): its source account. */
export const horizonTransactionSourceSchema = z.object({
  source_account: z.string().regex(/^G[A-Z2-7]{55}$/),
})

/**
 * One Horizon effect (`/transactions/{hash}/effects`). Credits and debits carry the account, the
 * asset and an exact 7-decimal amount; every other effect type keeps only what paging needs.
 */
export const horizonEffectSchema = z.object({
  type: z.string(),
  paging_token: z.string(),
  account: z.string().optional(),
  amount: z.string().optional(),
  asset_type: z.string().optional(),
  asset_code: z.string().optional(),
  asset_issuer: z.string().optional(),
  created_at: z.iso.datetime().transform((value) => new Date(value)),
})
export type HorizonEffect = z.output<typeof horizonEffectSchema>

export const horizonEffectsPageSchema = z.object({
  _embedded: z.object({ records: z.array(horizonEffectSchema) }),
})
