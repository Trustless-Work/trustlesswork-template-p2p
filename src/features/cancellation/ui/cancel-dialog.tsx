"use client"

import { useState } from "react"

import { Figures } from "@/components/shared/figures"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { choiceOptionVariants } from "@/components/ui/choice-option"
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
import { DECLARATION_TEXT } from "@/domain/cancellation"
import { amountText } from "@/helpers/trade-text.helper"

import { useCancelOrder } from "../hooks/use-cancel-order"
import type { CancellationOrder } from "../schemas/cancellation.schema"
import { describeCancelError } from "../utils/cancel-text"

interface CancelDialogProps {
  order: CancellationOrder
  onClose: () => void
}

/** What comes back and what the fees take, with the order's own percentages (FR-032, BR-02). */
const Return = ({ order }: { order: CancellationOrder }) => {
  const { assetCode } = order
  return (
    <>
      <Figures
        rows={[
          {
            label: "In escrow",
            value: amountText(order.assetAmount, assetCode),
          },
          {
            label: `Trustless Work fee, ${order.protocolFeePercent} %`,
            value: amountText(order.protocolFee, assetCode),
          },
          {
            label: `Platform fee, ${order.platformFeePercent} %`,
            value: amountText(order.platformFee, assetCode),
          },
          {
            label: "The seller gets back, estimated",
            value: amountText(order.estimatedNetAmount, assetCode),
          },
        ]}
      />
      <p className="text-sm text-muted-foreground">
        The seller bears both fees. The amounts recorded on the network are the
        final ones.
      </p>
    </>
  )
}

/**
 * Open while it is mounted, so the declaration starts unticked every time (FR-031). The buyer
 * cannot send without ticking it; the seller, who can only cancel before the deposit, has none.
 */
export const CancelDialog = ({ order, onClose }: CancelDialogProps) => {
  const [isDeclared, setIsDeclared] = useState(false)
  const { send, isSending, error } = useCancelOrder(order.id, onClose)
  const isBuyer = order.role === "buyer"
  // In custody the deposit is in the escrow; before it, nothing verified is (contract §4).
  const returnsFunds = order.state === "IN_CUSTODY"
  const canSend = (!isBuyer || isDeclared) && !isSending
  const failure = error && describeCancelError(error)
  const asset = amountText(order.assetAmount, order.assetCode)

  return (
    <Dialog
      open
      onOpenChange={(isOpen) => {
        if (!isOpen && !isSending) onClose()
      }}
    >
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Cancel this order</DialogTitle>
          <DialogDescription>
            The order ends for both of you. This cannot be undone.
          </DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="flex min-h-0 flex-1 flex-col"
          onSubmit={(event) => {
            event.preventDefault()
            if (canSend) send(isBuyer)
          }}
        >
          <DialogBody className="grid grid-cols-1 content-start md:grid-cols-2">
            <div className="flex min-w-0 flex-col gap-4 p-6">
              <p className="text-sm">
                {returnsFunds
                  ? `The ${asset} in escrow returns to the seller, minus the Trustless Work fee and the platform fee. It takes a few minutes, and nothing else can happen on the order meanwhile.`
                  : isBuyer
                    ? "The seller has not deposited yet."
                    : "You have not deposited yet."}
              </p>
              {isBuyer && (
                <label className={choiceOptionVariants()}>
                  <Checkbox
                    checked={isDeclared}
                    onCheckedChange={setIsDeclared}
                    disabled={isSending}
                  />
                  <span>{DECLARATION_TEXT}</span>
                </label>
              )}
            </div>
            <div className="flex min-w-0 flex-col gap-4 border-t bg-muted/50 p-6 md:border-s md:border-t-0">
              <h3 className="label-mono text-muted-foreground">
                {returnsFunds ? "What returns" : "Funds"}
              </h3>
              {returnsFunds ? (
                <Return order={order} />
              ) : (
                <p className="text-sm">
                  No deposit is in custody. If any {order.assetCode} reached the
                  escrow, it returns to the seller, minus fees.
                </p>
              )}
            </div>
          </DialogBody>
          <DialogFooter>
            {failure && (
              <Notice variant="error" title={failure.title}>
                {failure.description}
              </Notice>
            )}
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-sm text-muted-foreground">
                {isBuyer && !isDeclared && "Tick the declaration to cancel."}
              </p>
              <Button type="submit" size="lg" disabled={!canSend}>
                {isSending ? "Cancelling…" : "Cancel order"}
              </Button>
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
