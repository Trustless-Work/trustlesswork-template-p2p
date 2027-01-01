"use client"

import { Notice } from "@/components/ui/notice"
import type { OrderState } from "@/domain/order"
import { useTimeLeft } from "@/hooks/use-time-left"

import { phaseOf, type Viewer, WARNING_TITLE } from "../utils/deadline-text"

export interface PayingWarningProps {
  readonly state: OrderState
  readonly role: Viewer
  readonly assetCode: string
  readonly deadlineAt: string | null
  readonly clockOffset: number
  readonly isHeld: boolean
  readonly isSettling: boolean
}

/**
 * FR-042 (OD-B25): in the last 5 minutes to pay, the buyer reads what the end costs them. Only the
 * buyer, only in custody, never on a held or closing order, never after the deadline. The
 * countdown's live region says it once; this box is not a live region of its own.
 */
export const PayingWarning = ({
  state,
  role,
  assetCode,
  deadlineAt,
  clockOffset,
  isHeld,
  isSettling,
}: PayingWarningProps) => {
  const phase = phaseOf(useTimeLeft({ deadlineAt, clockOffset }))
  const isShown =
    role === "buyer" &&
    state === "IN_CUSTODY" &&
    !isHeld &&
    !isSettling &&
    phase === "warning"
  if (!isShown) return null

  return (
    <Notice live={false} title={WARNING_TITLE}>
      If you already paid, press <em>I have paid</em> now. After the limit the{" "}
      {assetCode} returns to the seller and you can no longer open a dispute.
    </Notice>
  )
}
