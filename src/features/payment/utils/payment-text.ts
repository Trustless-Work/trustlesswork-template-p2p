import type { SignatureText } from "@/hooks/use-signature"
import { HttpError } from "@/lib/http"

import type { SignedAction } from "../schemas/payment.schema"

/** What the person can do beside the message: read the order again, or nothing. */
export interface PaymentProblem extends SignatureText {
  readonly fix: "reload" | null
}

/** FR-029: every signature shows where it is. */
export const PHASE_TEXT = {
  preparing: "Preparing the transaction…",
  approving: "Sign it in your wallet",
  sending: "Sending…",
  checking: "Checking whether it was sent…",
  confirming: "Confirming on the network…",
  recording: "Confirmed. Updating the order…",
} as const
export type Phase = keyof typeof PHASE_TEXT

const WHO: Readonly<Record<SignedAction, string>> = {
  MARK_PAID: "buyer",
  APPROVE_AND_RELEASE: "seller",
}

/** The refusals of contract §2 and §3, and of the submit route: nothing was sent. */
function byCode(
  action: SignedAction
): Readonly<Record<string, PaymentProblem>> {
  const isNotice = action === "MARK_PAID"
  return {
    DEADLINE_PASSED: isNotice
      ? {
          title: "The time to pay is over",
          description:
            "Nothing was sent. Do not pay any more: the order can only be cancelled or disputed now.",
          fix: "reload",
        }
      : {
          title: "The time to confirm is over",
          description:
            "Nothing was sent. The order goes to the arbiter, who decides with the evidence of both.",
          fix: "reload",
        },
    ORDER_ON_HOLD: {
      title: "This order is on hold",
      description:
        "An operator is reviewing it on the network. Nothing was sent. You can try again once the hold is lifted.",
      fix: "reload",
    },
    ORDER_STATE_NOT_ALLOWED: {
      title: "The order moved on meanwhile",
      description: "Nothing was sent. The page shows where it stands now.",
      fix: "reload",
    },
    TRANSITION_NOT_ALLOWED: {
      title: "The order moved on meanwhile",
      description: "Nothing was sent. The page shows where it stands now.",
      fix: "reload",
    },
    SETTLEMENT_PENDING: {
      title: "The order is being cancelled",
      description: "Nothing was sent.",
      fix: "reload",
    },
    ESCROW_UNAVAILABLE: {
      // No answer, or a build that was not exactly this step (#69, #70): nothing was stored.
      title: "Trustless Work could not prepare it",
      description:
        "Nothing was prepared for you to sign, and nothing was sent. Try again in a few minutes.",
      fix: null,
    },
    ACTOR_NOT_ALLOWED: {
      title: isNotice
        ? "Only the buyer can say they paid"
        : "Only the seller can release",
      description: `The wallet in this browser is not the ${WHO[action]}'s. Nothing was sent. Sign in again with the ${WHO[action]}'s wallet.`,
      fix: null,
    },
    TRANSACTION_IN_FLIGHT: {
      title: "A transaction is already on its way",
      description:
        "Wait for the network to confirm it. Nothing new was prepared, and you do not need to sign again.",
      fix: "reload",
    },
    ALREADY_SUBMITTED: {
      title: "This transaction was already sent",
      description: "The network is confirming it. Do not sign it again.",
      fix: "reload",
    },
    XDR_MISMATCH: {
      title: "Your wallet returned a different transaction",
      description:
        "It is not the one prepared for this order, or another wallet signed it. Nothing was sent. Try again with the wallet you signed in with.",
      fix: null,
    },
    TRANSACTION_EXPIRED: {
      title: "The signature took too long",
      description:
        "A prepared transaction is valid for 5 minutes. Nothing was sent. Start again and sign it in time.",
      fix: null,
    },
    ORDER_NOT_FOUND: {
      title: "This order is not available",
      description: "Nothing was sent. Reload the page.",
      fix: "reload",
    },
    UNAUTHENTICATED: {
      title: "Your session ended",
      description: "Nothing was sent. Sign in again.",
      fix: null,
    },
  }
}

const NO_ANSWER: PaymentProblem = {
  title: "The server did not answer",
  description: "Nothing was prepared or sent. Try again.",
  fix: null,
}

const REFUSED: PaymentProblem = {
  title: "The server did not accept it",
  description: "Nothing was sent. Try again.",
  fix: null,
}

/** A refusal, or a failed build: nothing was signed or sent, and the code says why. */
export function describePaymentError(
  action: SignedAction,
  error: unknown
): PaymentProblem {
  const code = error instanceof HttpError ? error.code : undefined
  const known = byCode(action)[code ?? ""]
  if (known) return known
  return code ? REFUSED : NO_ANSWER
}

/**
 * The answer of a send was lost (connection, server error, unreadable answer): it may have been
 * sent. The page reads the server again before it offers anything.
 */
export function isUnknownResult(error: unknown): boolean {
  if (!(error instanceof HttpError)) return true
  return (
    error.kind === "network" ||
    error.kind === "invalid_response" ||
    (error.kind === "server" && error.code !== "ESCROW_UNAVAILABLE")
  )
}

export const NO_WALLET: PaymentProblem = {
  title: "Connect your wallet to sign",
  description:
    "Your wallet is not connected in this browser. Nothing was sent. Connect it at the top of the page, then try again.",
  fix: null,
}

/** The wallet kit has no codes; this is its rejection text (CV-16). */
const REJECTED = /user rejected|rejected this transaction|cancel|closed/i

export function describeSignError(error: unknown): PaymentProblem {
  const text = error instanceof Error ? error.message : String(error)
  return REJECTED.test(text)
    ? {
        title: "You declined in your wallet",
        description: "Nothing was sent. Sign again when you are ready.",
        fix: null,
      }
    : {
        title: "Your wallet did not sign it",
        description:
          "Nothing was sent. Try again; if it happens again, reload the page.",
        fix: null,
      }
}

export const UNKNOWN_SEND: SignatureText = {
  title: "We could not confirm it was sent",
  description:
    "The connection dropped before the server answered, so it may have been sent. Read where it stands before anything else; you will not be asked to sign it again blindly.",
}

export const UNSENT_AFTER_ALL: SignatureText = {
  title: "Your signature did not reach the server",
  description:
    "It was not sent. Send the same signature again; no new signature is needed.",
}

export const RATE_LIMITED: SignatureText = {
  title: "Trustless Work is busy",
  description:
    "Your signature is kept. Send it again in a moment; no new signature is needed.",
}

/** A transaction that ended without landing: nothing moved, and a new signature is possible. */
export function endedText(
  status: "FAILED" | "EXPIRED",
  errorCode: string | null
): SignatureText {
  return status === "EXPIRED"
    ? {
        title: "Your signature expired",
        description:
          "It did not reach the network in time. Nothing moved. Sign it again.",
      }
    : {
        title: "It failed on the network",
        description: `Nothing moved. Sign it again.${errorCode ? ` Code: ${errorCode}.` : ""}`,
      }
}

/** Sent, and Trustless Work answered with a code: it can still land, so the page keeps checking. */
export function sendProblemText(errorCode: string): SignatureText {
  return errorCode === "ESCROW_ALREADY_RELEASED"
    ? {
        title: "The escrow already reads as released",
        description:
          "The page keeps checking the network. The order completes as soon as the release is confirmed there. Do not sign again.",
      }
    : {
        title: "Trustless Work reported a problem",
        description: `Code: ${errorCode}. It can still land, so the page keeps checking. Do not sign again.`,
      }
}

/** The labels of the transactions of a result. */
export const TRANSACTION_LABELS: Readonly<Record<string, string>> = {
  DEPLOY: "The escrow created",
  FUND: "The deposit",
  MARK_PAID: "The payment notice",
  APPROVE_AND_RELEASE: "The release",
  WITHDRAW_EXCESS: "The excess returned",
  DISPUTE: "The dispute",
  RESOLVE_DISPUTE: "The decision",
}
