"use client"

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import type { FeePercents } from "@/domain/money"

import { AcceptForm } from "../ui/accept-form"
import type { OfferToAccept } from "../utils/plan-order"

interface AcceptOfferViewProps {
  offer: OfferToAccept
  fees: FeePercents
  onClose: () => void
}

/** Open while it is mounted. */
export const AcceptOfferView = ({
  offer,
  fees,
  onClose,
}: AcceptOfferViewProps) => {
  const { direction, assetCode, author } = offer
  const verb = direction === "SELL" ? "Buy" : "Sell"

  return (
    <Dialog
      open
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose()
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {verb} {assetCode}
          </DialogTitle>
          <DialogDescription>
            {direction === "SELL" ? "From" : "To"} {author.displayName}{" "}
            <span className="font-mono">{author.shortAddress}</span>
          </DialogDescription>
        </DialogHeader>
        <AcceptForm offer={offer} fees={fees} />
      </DialogContent>
    </Dialog>
  )
}
