import { z } from "zod"

export const profileSchema = z.object({ displayName: z.string().nullable() })

const paymentAccountSummarySchema = z.object({
  id: z.string(),
  methodCode: z.string(),
  fiatCurrency: z.string(),
  label: z.string(),
  maskedValue: z.string(),
})

export const paymentAccountListSchema = z.object({
  accounts: z.array(paymentAccountSummarySchema),
})

export const ownPaymentAccountSchema = paymentAccountSummarySchema.extend({
  details: z.record(z.string(), z.string()),
})

export type PaymentAccountSummary = z.infer<typeof paymentAccountSummarySchema>
export type OwnPaymentAccount = z.infer<typeof ownPaymentAccountSchema>
