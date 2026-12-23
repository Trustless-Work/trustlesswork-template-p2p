import { http } from "@/lib/http"
import type { DisplayNameChange } from "@/lib/schemas/display-name.schema"
import type {
  NewPaymentAccount,
  PaymentAccountChanges,
} from "@/lib/schemas/payment-account.schema"

import {
  ownPaymentAccountSchema,
  paymentAccountListSchema,
  profileSchema,
  type OwnPaymentAccount,
  type PaymentAccountSummary,
} from "../schemas/profile.schema"

const ACCOUNTS_PATH = "/api/payment-accounts"

export async function saveDisplayName(
  change: DisplayNameChange
): Promise<string | null> {
  return profileSchema.parse(await http.patch("/api/me", change)).displayName
}

export async function listPaymentAccounts(
  signal?: AbortSignal
): Promise<PaymentAccountSummary[]> {
  const response = await http.get(ACCOUNTS_PATH, { signal })
  return paymentAccountListSchema.parse(response).accounts
}

/** With the full details: only for the form that edits them. */
export async function readPaymentAccount(
  id: string,
  signal?: AbortSignal
): Promise<OwnPaymentAccount> {
  return ownPaymentAccountSchema.parse(
    await http.get(`${ACCOUNTS_PATH}/${id}`, { signal })
  )
}

export async function createPaymentAccount(
  account: NewPaymentAccount
): Promise<void> {
  await http.post(ACCOUNTS_PATH, account)
}

export async function updatePaymentAccount(
  id: string,
  { label, details }: PaymentAccountChanges
): Promise<void> {
  await http.patch(`${ACCOUNTS_PATH}/${id}`, { label, details })
}

export async function archivePaymentAccount(id: string): Promise<void> {
  await http.post(`${ACCOUNTS_PATH}/${id}/archive`)
}
