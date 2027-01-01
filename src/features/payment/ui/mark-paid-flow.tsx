"use client"

import { Button } from "@/components/ui/button"
import { Step } from "@/components/ui/step"

import { usePaymentSignature } from "../hooks/use-payment-signature"
import { PHASE_TEXT } from "../utils/payment-text"
import { SignatureNotices } from "./signature-notices"

interface MarkPaidFlowProps {
  orderId: string
  assetCode: string
  /** The server allows the notice now and the time to pay is not over. */
  canMark: boolean
  /** The caller's own one already on its way, as the order reports it: followed, with no button. */
  inFlightId: string | null
  /** The receipt uploader and list, of the evidence feature: the page puts it here. */
  receipts: React.ReactNode
  /** The last-minutes warning (FR-042), of the cancellation feature: shown above the button. */
  warning?: React.ReactNode
}

/**
 * *I have paid* (FR-006 to FR-008, FR-029): first an optional receipt, which moves nothing by
 * itself; then the buyer's signature. The order shows `PAYMENT_MARKED` only when the server
 * confirms the notice on the network.
 */
export const MarkPaidFlow = ({
  orderId,
  assetCode,
  canMark,
  inFlightId,
  receipts,
  warning,
}: MarkPaidFlowProps) => {
  const signature = usePaymentSignature(orderId, "MARK_PAID", inFlightId)
  const { phase, isWorking, isFollowing } = signature

  return (
    <ol className="flex flex-col divide-y">
      <Step
        number={1}
        title="Add a receipt (optional)"
        description="A photo or PDF of the transfer, or its bank reference. It helps if there is a dispute. Adding it alone changes nothing: the seller is not told until you say that you paid."
        state="todo"
      >
        {receipts}
      </Step>
      <Step
        number={2}
        title="Say that you paid"
        description={`Sign "I have paid" in your wallet once the transfer is sent. It tells the seller to check their account. It moves no money: the ${assetCode} stays in escrow until the seller releases it.`}
        state={
          signature.state.phase === "failed"
            ? "failed"
            : phase
              ? "running"
              : "current"
        }
        phase={phase ? PHASE_TEXT[phase] : undefined}
      >
        <SignatureNotices signature={signature} />
        {canMark && !isFollowing && (
          <>
            {warning}
            <Button onClick={() => signature.approve()} disabled={isWorking}>
              I have paid
            </Button>
          </>
        )}
      </Step>
    </ol>
  )
}
