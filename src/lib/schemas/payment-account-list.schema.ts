import { z } from "zod"

export const paymentAccountSummarySchema = z.object({
  id: z.string(),
  methodCode: z.string(),
  fiatCurrency: z.string(),
  label: z.string(),
  maskedValue: z.string(),
})

export const paymentAccountListSchema = z.object({
  accounts: z.array(paymentAccountSummarySchema),
})

export type PaymentAccountSummary = z.infer<typeof paymentAccountSummarySchema>
