"use client"

import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Notice } from "@/components/ui/notice"
import type { FeePercents } from "@/domain/money"

import { useBuyerPause } from "../hooks/use-buyer-pause"
import { AcceptForm } from "../ui/accept-form"
import type { OfferToAccept } from "../utils/plan-order"

interface AcceptOfferViewProps {
  offer: OfferToAccept
  fees: FeePercents
  onClose: () => void
}

/** In the user's own time zone. */
const localTime = new Intl.DateTimeFormat("en", {
  dateStyle: "medium",
  timeStyle: "short",
})

/** FR-012 (OD-B24): the buyer in the pause reads until when, and cannot confirm. */
const Paused = ({ until }: { until: string }) => (
  <>
    <DialogBody className="p-6">
      <Notice title="You cannot buy for now">
        You cancelled or let time run out on 3 orders in 24 hours. You can buy
        again after{" "}
        <time dateTime={until} className="font-mono">
          {localTime.format(new Date(until))}
        </time>
        .
      </Notice>
    </DialogBody>
    <DialogFooter>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-muted-foreground">Selling is not paused.</p>
        <Button size="lg" disabled>
          Confirm order
        </Button>
      </div>
    </DialogFooter>
  </>
)

/** Open while it is mounted. */
export const AcceptOfferView = ({
  offer,
  fees,
  onClose,
}: AcceptOfferViewProps) => {
  const { direction, assetCode, author } = offer
  const verb = direction === "SELL" ? "Buy" : "Sell"
  const pausedUntil = useBuyerPause(direction === "SELL")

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
        {pausedUntil ? (
          <Paused until={pausedUntil} />
        ) : (
          <AcceptForm offer={offer} fees={fees} />
        )}
      </DialogContent>
    </Dialog>
  )
}
