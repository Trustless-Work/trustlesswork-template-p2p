import { z } from "zod"

import { paymentAccountSummarySchema } from "@/lib/schemas/payment-account-list.schema"

export const profileSchema = z.object({ displayName: z.string().nullable() })

export const ownPaymentAccountSchema = paymentAccountSummarySchema.extend({
  details: z.record(z.string(), z.string()),
})

export type OwnPaymentAccount = z.infer<typeof ownPaymentAccountSchema>
