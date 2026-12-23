"use client"

import { Button } from "@/components/ui/button"
import { Notice } from "@/components/ui/notice"
import { Skeleton } from "@/components/ui/skeleton"
import { formatAmount } from "@/domain/money"
import { useWalletReadiness } from "@/hooks/use-wallet-readiness"
import { type EscrowAsset, isDecimalAmount } from "@/types"

function toText(balance: string): string {
  return isDecimalAmount(balance) ? formatAmount(balance) : balance
}

interface WalletBalancesProps {
  address: string
  asset: EscrowAsset
}

export const WalletBalances = ({ address, asset }: WalletBalancesProps) => {
  const { data, isError, isFetching, refetch } = useWalletReadiness(
    address,
    asset
  )

  if (isError && !data) {
    return (
      <Notice
        variant="error"
        title="The Stellar network did not answer"
        action={
          <Button
            variant="outline"
            size="sm"
            onClick={() => refetch()}
            disabled={isFetching}
          >
            {isFetching ? "Trying…" : "Try again"}
          </Button>
        }
      >
        We could not read your balances. The rest of your profile works.
      </Notice>
    )
  }

  const rows = [
    { label: "XLM", value: data && toText(data.xlm) },
    { label: asset.code, value: data && toText(data.assetBalance) },
    {
      label: `${asset.code} enabled`,
      value: data && (data.hasTrustline ? "Yes" : "No"),
    },
  ]

  return (
    <dl aria-busy={!data} className="flex flex-col divide-y">
      {rows.map(({ label, value }) => (
        <div
          key={label}
          className="flex items-center justify-between gap-4 py-3 first:pt-0 last:pb-0"
        >
          <dt className="label-mono text-muted-foreground">{label}</dt>
          <dd className="min-w-0 font-mono text-sm break-all">
            {value ?? <Skeleton className="h-5 w-20" />}
          </dd>
        </div>
      ))}
    </dl>
  )
}
