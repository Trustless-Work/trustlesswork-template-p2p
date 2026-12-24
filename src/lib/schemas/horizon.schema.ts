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
