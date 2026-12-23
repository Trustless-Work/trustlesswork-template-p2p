"use client"

import { useEffect, useRef, useState } from "react"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { useRouter } from "next/navigation"

import { HOME_PATH, withReturnPath } from "@/helpers/return-path.helper"
import { useWallet, type StellarWallet } from "@/hooks/use-wallet"
import { clientEnv } from "@/lib/env"

import { openSession } from "../services/session.service"
import type { EscrowAsset } from "../types/wallet-readiness"
import {
  savePendingReturnPath,
  takePendingReturnPath,
} from "../utils/pending-return-path"
import { isWalletReady } from "../utils/wallet-readiness"
import { walletReadinessOptions } from "./use-wallet-readiness"

export type SocialProvider = "google" | "github"

export type SignInStage =
  "unconfigured" | "choose" | "connecting" | "restore" | "opening" | "failed"

interface UseSignInOptions {
  /** Page to open afterwards, already checked. */
  readonly next: string
  readonly asset: EscrowAsset
}

export function useSignIn({ next, asset }: UseSignInOptions) {
  const router = useRouter()
  const queryClient = useQueryClient()
  const { wallet, walletStatus, isLoading, authError, clearAuthError, login } =
    useWallet()
  const [provider, setProvider] = useState<SocialProvider | null>(null)
  const [providerError, setProviderError] = useState<unknown>(null)
  const attemptedAddress = useRef<string | null>(null)

  const session = useMutation({
    mutationFn: async (connected: StellarWallet) => {
      const { walletAddress } = await openSession(connected)
      // Only to skip a page that would send them there anyway, so a failure does not matter.
      return queryClient
        .fetchQuery(walletReadinessOptions(walletAddress, asset))
        .catch(() => null)
    },
    onSuccess: (readiness) => {
      const pending = takePendingReturnPath()
      const path = next === HOME_PATH ? pending : next
      const isMissingSteps = readiness !== null && !isWalletReady(readiness)
      router.replace(
        isMissingSteps ? withReturnPath("/onboarding", path) : path
      )
    },
  })
  const { mutate: startSession } = session

  const canSign = wallet !== null && !walletStatus.needsDeviceApproval

  useEffect(() => {
    if (!canSign || attemptedAddress.current === wallet.address) return
    attemptedAddress.current = wallet.address
    startSession(wallet)
  }, [canSign, wallet, startSession])

  // Going back from the provider can restore this page as it was, waiting for the redirect.
  useEffect(() => {
    const reset = (event: PageTransitionEvent) => {
      if (event.persisted) setProvider(null)
    }
    window.addEventListener("pageshow", reset)
    return () => window.removeEventListener("pageshow", reset)
  }, [])

  const continueWith = async (chosen: SocialProvider) => {
    setProviderError(null)
    setProvider(chosen)
    try {
      savePendingReturnPath(next)
      await login(chosen)
    } catch (error) {
      setProviderError(error)
      setProvider(null)
    }
  }

  const stage = ((): SignInStage => {
    if (!clientEnv.cavos.appId) return "unconfigured"
    if (canSign) return session.isError ? "failed" : "opening"
    if (wallet) return "restore"
    return walletStatus.isDeploying ? "connecting" : "choose"
  })()

  return {
    stage,
    /** The kit is still looking for a previous sign-in. */
    isChecking: isLoading,
    provider,
    continueWith,
    error: session.error ?? providerError ?? authError,
    clearError: () => {
      setProviderError(null)
      clearAuthError()
    },
    retry: () => wallet && startSession(wallet),
  }
}
