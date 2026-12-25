"use client"

import { Button } from "@/components/ui/button"
import { Notice } from "@/components/ui/notice"

import type { usePaymentSignature } from "../hooks/use-payment-signature"
import { endedText, sendProblemText } from "../utils/payment-text"

/**
 * What stopped a signature, or what is still uncertain about it: one notice, with its one action.
 * A send whose answer was lost is never called a failure: it may have been sent.
 */
export const SignatureNotices = ({
  signature,
}: {
  signature: ReturnType<typeof usePaymentSignature>
}) => {
  const { state, ended, sendProblem } = signature

  if (state.phase === "failed") {
    const { problem } = state
    return (
      <Notice
        variant="error"
        title={problem.title}
        className="w-full"
        action={
          problem.fix === "reload" && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => signature.reload()}
            >
              Show where it stands
            </Button>
          )
        }
      >
        {problem.description}
      </Notice>
    )
  }
  if (state.phase === "unsent" || state.phase === "unconfirmed") {
    return (
      <Notice
        variant={state.phase === "unsent" ? "error" : "info"}
        title={state.text.title}
        className="w-full"
        action={
          state.phase === "unsent" ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() => signature.sendAgain()}
            >
              Send it again
            </Button>
          ) : (
            <Button
              variant="outline"
              size="sm"
              onClick={() => signature.checkAgain()}
            >
              Check again
            </Button>
          )
        }
      >
        {state.text.description}
      </Notice>
    )
  }
  if (ended) {
    const text = endedText(ended.status, ended.errorCode)
    return (
      <Notice title={text.title} className="w-full">
        {text.description}
      </Notice>
    )
  }
  if (sendProblem) {
    const text = sendProblemText(sendProblem)
    return (
      <Notice title={text.title} className="w-full">
        {text.description}
      </Notice>
    )
  }
  return null
}
