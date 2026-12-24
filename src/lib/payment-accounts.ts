import { http } from "@/lib/http"

import {
  type PaymentAccountSummary,
  paymentAccountListSchema,
} from "./schemas/payment-account-list.schema"

export async function listPaymentAccounts(
  signal?: AbortSignal
): Promise<PaymentAccountSummary[]> {
  const response = await http.get("/api/payment-accounts", { signal })
  return paymentAccountListSchema.parse(response).accounts
}
