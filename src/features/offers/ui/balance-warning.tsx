"use client"

import { Notice } from "@/components/ui/notice"
import { ASSET_DECIMALS, compareAmounts, parseAmount } from "@/domain/money"
import { amountText } from "@/helpers/trade-text.helper"
import { useWalletReadiness } from "@/hooks/use-wallet-readiness"
import type { EscrowAsset } from "@/types"

interface BalanceWarningProps {
  address: string
  asset: EscrowAsset
  totalAmount: string
}

/** Never blocks: the seller deposits in each order, not now. */
export const BalanceWarning = ({
  address,
  asset,
  totalAmount,
}: BalanceWarningProps) => {
  const { data } = useWalletReadiness(address, asset)
  const total = parseAmount(totalAmount, ASSET_DECIMALS)
  const balance = parseAmount(data?.assetBalance ?? "", ASSET_DECIMALS)
  if (!total || !balance || compareAmounts(balance, total) >= 0) return null

  return (
    <Notice title="Your wallet has less than this total">
      You have {amountText(balance, asset.code)}. You can publish, but you need
      enough for each order when somebody accepts.
    </Notice>
  )
}
