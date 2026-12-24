"use client"

import { queryOptions, useQuery } from "@tanstack/react-query"

import { listPaymentAccounts } from "@/lib/payment-accounts"

export const paymentAccountsOptions = queryOptions({
  queryKey: ["payment-accounts"] as const,
  queryFn: ({ signal }) => listPaymentAccounts(signal),
})

/** The active accounts of the user, with the value masked. */
export function usePaymentAccounts() {
  return useQuery(paymentAccountsOptions)
}
