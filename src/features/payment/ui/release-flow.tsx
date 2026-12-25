"use client"

import { Button } from "@/components/ui/button"
import { Notice } from "@/components/ui/notice"
import { amountText } from "@/helpers/trade-text.helper"
import type { DecimalAmount } from "@/types"

import { usePaymentSignature } from "../hooks/use-payment-signature"
import { PHASE_TEXT } from "../utils/payment-text"
import { SignatureNotices } from "./signature-notices"

interface ReleaseFlowProps {
  orderId: string
  assetAmount: DecimalAmount
  assetCode: string
  /** The server allows the release now and the time to confirm is not over. */
  canRelease: boolean
  /** The caller's own one already on its way, as the order reports it: followed, with no button. */
  inFlightId: string | null
  /** Which account the buyer received, or why it is not shown. */
  account: React.ReactNode
  /** The buyer's receipts, of the evidence feature: the page puts them here. */
  receipts: React.ReactNode
}

/**
 * *Confirm and release* (FR-011, FR-012, FR-029): where the money should be, what the buyer sent
 * as a receipt, and before the button that a release cannot be undone and that only the bank
 * account counts (BR-05, BR-06). The order completes only when the server confirms it.
 */
export const ReleaseFlow = ({
  orderId,
  assetAmount,
  assetCode,
  canRelease,
  inFlightId,
  account,
  receipts,
}: ReleaseFlowProps) => {
  const signature = usePaymentSignature(
    orderId,
    "APPROVE_AND_RELEASE",
    inFlightId
  )
  const { phase, isWorking, isFollowing } = signature

  return (
    <div className="flex flex-col gap-6">
      {account}
      <div className="flex flex-col gap-3">
        <h3 className="font-medium">Receipts from the buyer</h3>
        {receipts}
      </div>
      <div className="flex flex-col items-start gap-4 border-t pt-6">
        <Notice title="A release cannot be undone" className="w-full">
          Check your own bank account, not the receipt: a receipt can be edited
          or fake. Release only when the money is in your account. Then{" "}
          {amountText(assetAmount, assetCode)} leave the escrow for the buyer,
          minus fees.
        </Notice>
        {phase && (
          <p role="status" className="text-sm font-medium">
            {PHASE_TEXT[phase]}
          </p>
        )}
        <SignatureNotices signature={signature} />
        {canRelease && !isFollowing && (
          <Button onClick={() => signature.approve()} disabled={isWorking}>
            Confirm and release
          </Button>
        )}
      </div>
    </div>
  )
}
