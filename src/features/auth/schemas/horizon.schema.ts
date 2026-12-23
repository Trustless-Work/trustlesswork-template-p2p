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
