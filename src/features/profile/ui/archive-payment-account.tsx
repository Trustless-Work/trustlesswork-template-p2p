"use client"

import { Button } from "@/components/ui/button"
import { Notice } from "@/components/ui/notice"
import type { PaymentAccountSummary } from "@/lib/schemas/payment-account-list.schema"

import { useArchivePaymentAccount } from "../hooks/use-payment-accounts"
import { describeRequestError } from "../utils/describe-request-error"

interface ArchivePaymentAccountProps {
  account: PaymentAccountSummary
  onClose: () => void
  onGone: () => void
}

export const ArchivePaymentAccount = ({
  account,
  onClose,
  onGone,
}: ArchivePaymentAccountProps) => {
  const { mutate, isPending, error } = useArchivePaymentAccount(
    account.id,
    onGone
  )
  const failure = error && describeRequestError(error)

  return (
    <div className="flex flex-col items-start gap-3">
      {failure ? (
        <Notice variant="error" title={failure.title} className="w-full">
          {failure.description}
        </Notice>
      ) : (
        <p role="status" className="text-sm text-muted-foreground">
          Archive {account.label}? You cannot use it in new offers or bring it
          back. Orders you already have do not change.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          variant="secondary"
          size="sm"
          onClick={() => mutate()}
          disabled={isPending}
        >
          {isPending ? "Archiving…" : "Yes, archive"}
        </Button>
        <Button
          autoFocus
          variant="outline"
          size="sm"
          onClick={onClose}
          disabled={isPending}
        >
          Keep it
        </Button>
      </div>
    </div>
  )
}
