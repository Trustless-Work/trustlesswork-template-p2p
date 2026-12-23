"use client"

import { useEffect, useRef } from "react"
import { useRouter } from "next/navigation"

import { Button } from "@/components/ui/button"
import { Notice } from "@/components/ui/notice"
import { useWallet } from "@/hooks/use-wallet"

import { useWalletReadiness } from "../hooks/use-wallet-readiness"
import type { EscrowAsset } from "../types/wallet-readiness"
import { OnboardingSkeleton } from "../ui/onboarding-skeleton"
import { OnboardingSteps } from "../ui/onboarding-steps"
import { isWalletReady } from "../utils/wallet-readiness"

interface OnboardingViewProps {
  address: string
  asset: EscrowAsset
  next: string
}

export const OnboardingView = ({
  address,
  asset,
  next,
}: OnboardingViewProps) => {
  const router = useRouter()
  const { wallet, isLoading, walletStatus } = useWallet()
  const { data, isError, isFetching, refetch } = useWalletReadiness(
    address,
    asset
  )
  // Only skip a wallet that arrives ready: whoever finishes here still sees the optional steps.
  const isFirstReading = useRef(true)

  useEffect(() => {
    if (!data || !isFirstReading.current) return
    isFirstReading.current = false
    if (isWalletReady(data)) router.replace(next)
  }, [data, next, router])

  const isConnecting = isLoading || walletStatus.isDeploying

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 className="headline text-2xl">Prepare your wallet</h1>
        <p className="text-muted-foreground">
          Two steps on the test network, and you can trade.
        </p>
      </div>
      {isError && !data ? (
        <Notice
          variant="error"
          title="The Stellar network did not answer"
          action={
            <Button variant="outline" size="sm" onClick={() => refetch()}>
              Try again
            </Button>
          }
        >
          We could not read your wallet, so we do not know what is missing.
        </Notice>
      ) : !data || isConnecting ? (
        <OnboardingSkeleton />
      ) : (
        wallet &&
        !walletStatus.needsDeviceApproval && (
          <OnboardingSteps
            wallet={wallet}
            asset={asset}
            readiness={data}
            isRefreshing={isFetching}
            onRefresh={refetch}
            next={next}
          />
        )
      )}
    </div>
  )
}
