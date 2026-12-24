"use client"

import { useRef, useState } from "react"

import { Button } from "@/components/ui/button"
import { amountText, methodsText } from "@/helpers/trade-text.helper"

import type { OwnOffer } from "../schemas/offer-response.schema"
import { limitsText } from "../utils/offer-text"
import { OfferSituationChip } from "./offer-situation-chip"
import { WithdrawOffer } from "./withdraw-offer"

interface OwnOfferRowProps {
  offer: OwnOffer
  isAsking: boolean
  /** Another row is asking. */
  isDisabled: boolean
  onAskingChange: (isAsking: boolean) => void
}

export const OwnOfferRow = ({
  offer,
  isAsking,
  isDisabled,
  onAskingChange,
}: OwnOfferRowProps) => {
  const { direction, assetCode, fiatCurrency, situation, orderCount } = offer
  const title = useRef<HTMLHeadingElement>(null)
  // "Keep it" returns the focus to the button that asked.
  const [wasKept, setWasKept] = useState(false)
  const name = `${direction === "SELL" ? "Sell" : "Buy"} ${assetCode} for ${fiatCurrency}`
  const price = amountText(offer.price, fiatCurrency)
  const figures = [
    { label: "Price", value: price },
    {
      label: "Available",
      value: `${amountText(offer.availableAmount, assetCode)} of ${amountText(offer.totalAmount, assetCode)}`,
    },
    { label: "Limits", value: limitsText(offer) },
    { label: "Orders", value: String(orderCount) },
  ]

  return (
    <li className="flex flex-col gap-4 py-6 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-3">
            <h2 ref={title} tabIndex={-1} className="font-medium outline-none">
              {name}
            </h2>
            <OfferSituationChip situation={situation} />
          </div>
          <p className="text-sm text-muted-foreground">
            {methodsText(offer.methodCodes)} · {offer.paymentWindowMinutes} min
            to pay
          </p>
        </div>
        {situation !== "WITHDRAWN" && !isAsking && (
          <Button
            autoFocus={wasKept}
            variant="outline"
            size="sm"
            aria-label={`Withdraw: ${name} at ${price}`}
            onClick={() => onAskingChange(true)}
            disabled={isDisabled}
          >
            Withdraw
          </Button>
        )}
      </div>
      <dl className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {figures.map(({ label, value }) => (
          <div key={label} className="flex min-w-0 flex-col gap-1">
            <dt className="label-mono text-muted-foreground">{label}</dt>
            <dd className="font-mono text-sm">{value}</dd>
          </div>
        ))}
      </dl>
      {isAsking && (
        <WithdrawOffer
          offer={offer}
          onClose={() => {
            setWasKept(true)
            onAskingChange(false)
          }}
          onWithdrawn={() => {
            onAskingChange(false)
            title.current?.focus()
          }}
        />
      )}
    </li>
  )
}
