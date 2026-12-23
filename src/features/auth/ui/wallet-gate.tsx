"use client"

import { useEffect } from "react"
import { useRouter } from "next/navigation"

import { withReturnPath } from "@/helpers/return-path.helper"

import { useWalletReadiness } from "../hooks/use-wallet-readiness"
import type { EscrowAsset } from "../types/wallet-readiness"
import { isWalletReady } from "../utils/wallet-readiness"

interface WalletGateProps {
  address: string
  asset: EscrowAsset
  children: React.ReactNode
}

/** Unknown is not "not ready": when the network does not answer, the page stays. */
export const WalletGate = ({ address, asset, children }: WalletGateProps) => {
  const router = useRouter()
  const { data } = useWalletReadiness(address, asset)
  const isMissingSteps = data !== undefined && !isWalletReady(data)

  useEffect(() => {
    if (!isMissingSteps) return
    const { pathname, search } = window.location
    router.replace(withReturnPath("/onboarding", pathname + search))
  }, [isMissingSteps, router])

  return isMissingSteps ? null : children
}
