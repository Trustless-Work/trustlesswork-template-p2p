"use client"

import { queryOptions, useQuery } from "@tanstack/react-query"

import { readWallet } from "../services/stellar.service"
import type { EscrowAsset } from "../types/wallet-readiness"

const STALE_MS = 5_000

export function walletReadinessOptions(address: string, asset: EscrowAsset) {
  return queryOptions({
    queryKey: ["wallet-readiness", address, asset] as const,
    queryFn: ({ signal }) => readWallet(address, asset, signal),
    staleTime: STALE_MS,
  })
}

export function useWalletReadiness(address: string, asset: EscrowAsset) {
  return useQuery(walletReadinessOptions(address, asset))
}
