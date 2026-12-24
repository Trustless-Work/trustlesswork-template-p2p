"use client"

import { Button } from "@/components/ui/button"
import { Notice } from "@/components/ui/notice"
import { Skeleton } from "@/components/ui/skeleton"
import { findPaymentMethod } from "@/domain/payment-method"
import type { PaymentAccountSummary } from "@/lib/schemas/payment-account-list.schema"

import {
  useOwnPaymentAccount,
  useRefreshPaymentAccounts,
} from "../hooks/use-payment-accounts"
import { describeRequestError } from "../utils/describe-request-error"
import { PaymentAccountForm } from "./payment-account-form"

const PaymentAccountFormSkeleton = ({
  account,
}: {
  account: PaymentAccountSummary
}) => {
  const fields = findPaymentMethod(account.methodCode)?.fields ?? []

  return (
    <div role="status" className="flex flex-col gap-6">
      <span className="sr-only">Loading the details</span>
      <Skeleton className="h-6 w-40" />
      <Skeleton className="h-10 w-full" />
      {[...fields.map(({ name }) => name), "label"].map((name) => (
        <div key={name} className="flex flex-col gap-3">
          <Skeleton className="h-4 w-28" />
          <Skeleton className="h-13.5 w-full rounded-control" />
        </div>
      ))}
      <div className="flex gap-2">
        <Skeleton className="h-9 w-32 rounded-full" />
        <Skeleton className="h-9 w-20 rounded-full" />
      </div>
    </div>
  )
}

interface EditPaymentAccountProps {
  account: PaymentAccountSummary
  onClose: () => void
}

export const EditPaymentAccount = ({
  account,
  onClose,
}: EditPaymentAccountProps) => {
  const { data, error, refetch } = useOwnPaymentAccount(account.id)
  const { refresh } = useRefreshPaymentAccounts()

  if (data) return <PaymentAccountForm account={data} onClose={onClose} />
  if (!error) return <PaymentAccountFormSkeleton account={account} />

  const { title, description } = describeRequestError(error)
  return (
    <div className="flex flex-col items-start gap-3">
      <Notice
        variant="error"
        title={title}
        className="w-full"
        action={
          <Button variant="outline" size="sm" onClick={() => refetch()}>
            Try again
          </Button>
        }
      >
        {description}
      </Notice>
      <Button
        variant="outline"
        size="sm"
        onClick={() => {
          onClose()
          // The account may be gone: the list says so.
          void refresh()
        }}
      >
        Close
      </Button>
    </div>
  )
}
