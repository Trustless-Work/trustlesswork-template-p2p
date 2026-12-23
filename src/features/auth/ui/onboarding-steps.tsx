"use client"

import { useState } from "react"
import Link from "next/link"

import { CopyButton } from "@/components/shared/copy-button"
import { TextLink } from "@/components/shared/text-link"
import { Button, buttonVariants } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import {
  accountUrl,
  shortenAddress,
  transactionUrl,
} from "@/helpers/stellar.helper"
import { useWallet, type StellarWallet } from "@/hooks/use-wallet"
import { cn } from "@/lib/utils"

import { useOnboarding } from "../hooks/use-onboarding"
import type { EscrowAsset, WalletReadiness } from "../types/wallet-readiness"
import { hasEnoughXlm, isWalletReady } from "../utils/wallet-readiness"
import { OnboardingStep } from "./onboarding-step"

const FAUCET_URL = "https://faucet.circle.com/"

function stateOf(isDone: boolean, isRunning: boolean) {
  if (isDone) return "done"
  return isRunning ? "running" : "todo"
}

interface OnboardingStepsProps {
  wallet: StellarWallet
  asset: EscrowAsset
  readiness: WalletReadiness
  isRefreshing: boolean
  onRefresh: () => void
  next: string
}

export const OnboardingSteps = ({
  wallet,
  asset,
  readiness,
  isRefreshing,
  onRefresh,
  next,
}: OnboardingStepsProps) => {
  const { walletStatus, passkeySupported } = useWallet()
  const { hashes, fundAccount, enableAsset, addBackup } = useOnboarding({
    wallet,
    asset,
  })
  // What was already done when the page opened is not shown at all.
  const [initial] = useState(readiness)
  const isFunded = hasEnoughXlm(readiness)
  const hasAsset = Number(readiness.assetBalance) > 0

  const proofOf = (hash?: string) => (
    <TextLink href={hash ? transactionUrl(hash) : accountUrl(wallet.address)}>
      {hash ? "View transaction" : "View account"}
    </TextLink>
  )

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <ol className="flex flex-col divide-y">
          {!hasEnoughXlm(initial) && (
            <OnboardingStep
              title="Fund your account"
              description="Every escrow transaction costs a little XLM, paid by whoever signs it. On testnet it is free."
              state={stateOf(isFunded, fundAccount.isPending)}
              error={fundAccount.error}
            >
              {isFunded ? (
                proofOf(hashes.account)
              ) : (
                <Button
                  onClick={() => fundAccount.mutate()}
                  disabled={fundAccount.isPending}
                >
                  {fundAccount.isPending ? "Funding…" : "Get test XLM"}
                </Button>
              )}
            </OnboardingStep>
          )}
          {!initial.hasTrustline && (
            <OnboardingStep
              title={`Enable ${asset.code}`}
              description={`Your account must accept ${asset.code} before it can hold it. You approve this in your wallet.`}
              state={stateOf(readiness.hasTrustline, enableAsset.isPending)}
              error={enableAsset.error}
            >
              {readiness.hasTrustline
                ? proofOf(hashes.asset)
                : isFunded && (
                    <Button
                      onClick={() => enableAsset.mutate()}
                      disabled={enableAsset.isPending}
                    >
                      {enableAsset.isPending
                        ? "Enabling…"
                        : `Enable ${asset.code}`}
                    </Button>
                  )}
            </OnboardingStep>
          )}
          <OnboardingStep
            title={`Get test ${asset.code}`}
            description="Only to sell: it is what you deposit. Ask Circle's faucet for it on Stellar Testnet with your address."
            state={stateOf(hasAsset, false)}
            isOptional
          >
            {hasAsset
              ? proofOf()
              : readiness.hasTrustline && (
                  <div className="flex w-full flex-wrap items-center gap-3">
                    <span className="font-mono text-xs">
                      {shortenAddress(wallet.address)}
                    </span>
                    <CopyButton text={wallet.address} label="your address" />
                    <TextLink href={FAUCET_URL}>Open the faucet</TextLink>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={onRefresh}
                      disabled={isRefreshing}
                    >
                      {isRefreshing ? "Checking…" : "Check again"}
                    </Button>
                  </div>
                )}
          </OnboardingStep>
          {(passkeySupported || walletStatus.hasPasskey) && (
            <OnboardingStep
              title="Add a passkey"
              description="A second way back to your wallet from a new device, with your face, fingerprint or PIN."
              state={stateOf(walletStatus.hasPasskey, addBackup.isPending)}
              isOptional
              error={addBackup.error}
            >
              {!walletStatus.hasPasskey && (
                <Button
                  variant="outline"
                  onClick={() => addBackup.mutate()}
                  disabled={addBackup.isPending}
                >
                  {addBackup.isPending ? "Adding…" : "Add a passkey"}
                </Button>
              )}
            </OnboardingStep>
          )}
        </ol>
      </Card>
      {isWalletReady(readiness) && (
        <Link href={next} className={cn(buttonVariants({ size: "lg" }))}>
          Continue
        </Link>
      )}
    </div>
  )
}
