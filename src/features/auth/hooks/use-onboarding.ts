"use client"

import { useState } from "react"
import { useMutation, useQueryClient } from "@tanstack/react-query"

import { hasEnoughXlm } from "@/helpers/wallet-readiness.helper"
import { useWallet, type StellarWallet } from "@/hooks/use-wallet"
import { walletReadinessOptions } from "@/hooks/use-wallet-readiness"
import { fundWithFriendbot } from "@/lib/stellar-network"
import type { EscrowAsset, WalletReadiness } from "@/types"

const CHECK_EVERY_MS = 1_500
const MAX_CHECKS = 10

interface UseOnboardingOptions {
  readonly wallet: StellarWallet
  readonly asset: EscrowAsset
}

/** Each step acts, then waits until the network shows its result. */
export function useOnboarding({ wallet, asset }: UseOnboardingOptions) {
  const queryClient = useQueryClient()
  const { enrollPasskeyDefault } = useWallet()
  const [hashes, setHashes] = useState<{ account?: string; asset?: string }>({})
  const options = walletReadinessOptions(wallet.address, asset)

  const waitUntil = async (isDone: (state: WalletReadiness) => boolean) => {
    for (let check = 0; check < MAX_CHECKS; check++) {
      const state = await queryClient.fetchQuery({ ...options, staleTime: 0 })
      if (isDone(state)) return
      await new Promise((resolve) => setTimeout(resolve, CHECK_EVERY_MS))
    }
    throw new Error("The step timed out before the network confirmed it")
  }

  const fundAccount = useMutation({
    mutationFn: async () => {
      const hash = await fundWithFriendbot(wallet.address)
      if (hash) setHashes((current) => ({ ...current, account: hash }))
      await waitUntil(hasEnoughXlm)
    },
  })

  const enableAsset = useMutation({
    mutationFn: async () => {
      // The kit may not know yet that friendbot created the account.
      if (wallet.status === "undeployed") await wallet.create()
      const hash = await wallet.addTrustline({ ...asset })
      setHashes((current) => ({ ...current, asset: hash }))
      await waitUntil(({ hasTrustline }) => hasTrustline)
    },
  })

  const addBackup = useMutation({ mutationFn: enrollPasskeyDefault })

  return { hashes, fundAccount, enableAsset, addBackup }
}
