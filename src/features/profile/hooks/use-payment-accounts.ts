"use client"

import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"
import { toast } from "sonner"

import { HttpError } from "@/lib/http"

import {
  archivePaymentAccount,
  listPaymentAccounts,
  readPaymentAccount,
} from "../services/profile.service"
import { describeRequestError } from "../utils/describe-request-error"

const accountsOptions = queryOptions({
  queryKey: ["payment-accounts"] as const,
  queryFn: ({ signal }) => listPaymentAccounts(signal),
})

export function usePaymentAccounts() {
  return useQuery(accountsOptions)
}

/** Full details: read when the form opens, and forgotten when it closes. */
export function useOwnPaymentAccount(id: string) {
  return useQuery({
    queryKey: ["payment-account", id] as const,
    queryFn: ({ signal }) => readPaymentAccount(id, signal),
    staleTime: Infinity,
    gcTime: 0,
  })
}

/** Reads the list again after a change, or when it turns out to be old. */
export function useRefreshPaymentAccounts() {
  const queryClient = useQueryClient()
  const refresh = () => queryClient.invalidateQueries(accountsOptions)

  return {
    refresh,
    /** An account that is gone leaves the list, and its row cannot say why. */
    refreshIfGone: async (error: Error): Promise<boolean> => {
      if (!(error instanceof HttpError) || error.kind !== "not_found") {
        return false
      }
      toast.error(describeRequestError(error).title)
      await refresh()
      return true
    },
  }
}

/** `onGone` runs when the account is no longer in the list, archived here or before. */
export function useArchivePaymentAccount(id: string, onGone: () => void) {
  const { refresh, refreshIfGone } = useRefreshPaymentAccounts()

  return useMutation({
    mutationFn: () => archivePaymentAccount(id),
    onSuccess: async () => {
      toast.success("Account archived")
      await refresh()
      onGone()
    },
    onError: async (error) => {
      if (await refreshIfGone(error)) onGone()
    },
  })
}
