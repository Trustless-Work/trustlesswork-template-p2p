"use client"

import { useState } from "react"

import { Notice } from "@/components/ui/notice"
import type { OrderState } from "@/domain/order"
import { useTimeLeft } from "@/hooks/use-time-left"

import {
  consequenceText,
  type DeadlinePhase,
  phaseOf,
  type Viewer,
  WARNING_TITLE,
  warningAnnouncement,
} from "../utils/deadline-text"

/**
 * The one live region of the countdown (FR-034, SC-007). It is empty when it appears and speaks
 * only when the last 5 minutes start while the page is open: never every second, and never again
 * on a reload inside them. The end is the step's own text, which the room announces once.
 */
const Announcer = ({ phase, text }: { phase: DeadlinePhase; text: string }) => {
  const [firstPhase] = useState(phase)
  const message = phase === "warning" && firstPhase === "calm" ? text : ""
  return (
    <p className="sr-only" aria-live="polite" aria-atomic="true">
      {message}
    </p>
  )
}

export interface DeadlineNoticeProps {
  readonly state: OrderState
  readonly role: Viewer
  readonly assetCode: string
  readonly deadlineAt: string | null
  readonly clockOffset: number
  readonly isHeld: boolean
  readonly isSettling: boolean
}

/**
 * What happens when the time of this step ends (FR-033), with a warning in its last 5 minutes.
 * Nothing on a held order (no limit acts, OD-B20) or one being closed: the step says so.
 */
export const DeadlineNotice = ({
  state,
  role,
  assetCode,
  deadlineAt,
  clockOffset,
  isHeld,
  isSettling,
}: DeadlineNoticeProps) => {
  const phase = phaseOf(useTimeLeft({ deadlineAt, clockOffset }))
  const consequence = consequenceText(state, role, assetCode)
  if (isHeld || isSettling || phase === null || consequence === null) {
    return null
  }

  // The paying buyer's warning sits above "I have paid" (FR-042): here it is only heard.
  const isPaying = state === "IN_CUSTODY" && role === "buyer"
  return (
    <>
      {phase === "warning" && !isPaying ? (
        <Notice live={false} title={WARNING_TITLE}>
          {consequence}
        </Notice>
      ) : (
        phase !== "over" && (
          <p className="text-sm text-muted-foreground">{consequence}</p>
        )
      )}
      <Announcer
        key={deadlineAt}
        phase={phase}
        text={warningAnnouncement(state, role, assetCode)}
      />
    </>
  )
}
