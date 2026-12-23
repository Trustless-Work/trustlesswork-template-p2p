"use client"

import { BankIcon } from "@hugeicons/core-free-icons"

import { NoData } from "@/components/shared/no-data"
import { Button } from "@/components/ui/button"
import { Notice } from "@/components/ui/notice"
import { Skeleton } from "@/components/ui/skeleton"

import { usePaymentAccounts } from "../hooks/use-payment-accounts"
import { PaymentAccountRow, type RowPanel } from "./payment-account-row"

const LIST_CLASS = "flex flex-col divide-y"

const PaymentAccountsSkeleton = () => (
  <div role="status" className={LIST_CLASS}>
    <span className="sr-only">Loading your accounts</span>
    {[1, 2, 3].map((row) => (
      <div
        key={row}
        className="flex flex-wrap items-center justify-between gap-3 py-5 last:pb-0 first-of-type:pt-0"
      >
        <div className="flex flex-col gap-1">
          <Skeleton className="h-6 w-28" />
          <Skeleton className="h-5 w-40" />
          <Skeleton className="h-5 w-20" />
        </div>
        <div className="flex gap-2">
          <Skeleton className="h-8 w-14 rounded-full" />
          <Skeleton className="h-8 w-20 rounded-full" />
        </div>
      </div>
    ))}
  </div>
)

export type OpenPanel = { readonly id: string; readonly panel: RowPanel }

interface PaymentAccountsListProps {
  open: OpenPanel | null
  isAdding: boolean
  onOpenChange: (open: OpenPanel | null) => void
  onGone: () => void
}

export const PaymentAccountsList = ({
  open,
  isAdding,
  onOpenChange,
  onGone,
}: PaymentAccountsListProps) => {
  const { data, isError, isFetching, refetch } = usePaymentAccounts()

  if (!data) {
    return isError ? (
      <Notice
        variant="error"
        title="We could not read your accounts"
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
        They are safe. Check your connection.
      </Notice>
    ) : (
      <PaymentAccountsSkeleton />
    )
  }

  if (data.length === 0) {
    return isAdding ? null : (
      <NoData
        icon={BankIcon}
        title="No accounts yet"
        description="Add where buyers send you the money. You need one to sell."
      />
    )
  }

  return (
    <ul className={LIST_CLASS}>
      {data.map((account) => {
        const isOpen = open?.id === account.id
        return (
          <PaymentAccountRow
            key={account.id}
            account={account}
            panel={isOpen ? open.panel : null}
            isDisabled={isAdding || (open !== null && !isOpen)}
            onPanelChange={(panel) =>
              onOpenChange(panel && { id: account.id, panel })
            }
            onGone={onGone}
          />
        )
      })}
    </ul>
  )
}
