"use client"

import { Button } from "@/components/ui/button"
import { Notice } from "@/components/ui/notice"

import { useWithdrawOffer } from "../hooks/use-offers"
import type { OwnOffer } from "../schemas/offer-response.schema"
import { describeOfferError } from "../utils/describe-offer-error"

interface WithdrawOfferProps {
  offer: OwnOffer
  onClose: () => void
  onWithdrawn: () => void
}

export const WithdrawOffer = ({
  offer: { id, orderCount },
  onClose,
  onWithdrawn,
}: WithdrawOfferProps) => {
  const { mutate, isPending, error } = useWithdrawOffer(id, onWithdrawn)
  const failure = error && describeOfferError(error)

  return (
    <div className="flex flex-col items-start gap-3">
      {failure ? (
        <Notice variant="error" title={failure.title} className="w-full">
          {failure.description}
        </Notice>
      ) : (
        <p role="status" className="text-sm text-muted-foreground">
          Withdraw this offer? It leaves the market and cannot come back.{" "}
          {orderCount > 0
            ? "Its open orders continue with the same conditions."
            : "It has no orders."}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          variant="secondary"
          size="sm"
          onClick={() => mutate()}
          disabled={isPending}
        >
          {isPending ? "Withdrawing…" : "Yes, withdraw"}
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
