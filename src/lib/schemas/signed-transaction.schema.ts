import { z } from "zod"

/** Far above a Soroban deploy envelope; a bound for the parser, not a rule of Stellar. */
const MAX_XDR_LENGTH = 20_000

export const signedTransactionSchema = z.object({
  signedXdr: z.string().min(1).max(MAX_XDR_LENGTH),
})
