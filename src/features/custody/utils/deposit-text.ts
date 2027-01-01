import type { DepositCheckReason } from "@/domain/deposit-verification"
import { EXCESS_WATCH_DAYS, MIN_EXCESS } from "@/domain/excess"
import { HttpError } from "@/lib/http"

import type { ReadinessProblem } from "../schemas/deposit.schema"

export interface DepositText {
  readonly title: string
  readonly description: string
}

/** What the seller should do next, beside the message. */
export type Fix = "onboarding" | "faucet" | "retry" | "reload" | null

export interface DepositProblem extends DepositText {
  readonly fix: Fix
}

export const FAUCET_URL = "https://faucet.circle.com/"

export const STEP_TEXT = {
  DEPLOY: {
    title: "Create the escrow",
    description:
      "A contract on Stellar for this order only. It holds the funds until the order ends.",
  },
  FUND: {
    title: "Deposit",
    description: "Moves the amount from your wallet into the escrow.",
  },
  VERIFY: {
    title: "Verify",
    description:
      "The app checks the escrow and the deposit on the network. Then the buyer can pay.",
  },
} as const

export const PHASE_TEXT = {
  preparing: "Preparing the transaction…",
  approving: "Approve it in your wallet",
  sending: "Sending…",
  confirming: "Confirming on the network…",
  recording: "Recording the escrow…",
  checking: "Checking the deposit…",
} as const
export type Phase = keyof typeof PHASE_TEXT

export function readinessText(
  problem: ReadinessProblem,
  asset: { code: string; amount: string; balance: string }
): DepositProblem {
  switch (problem) {
    case "NO_XLM":
      return {
        title: "Your wallet needs XLM",
        description:
          "Each approval costs a little XLM, paid by your wallet. Get at least 5 XLM in wallet setup; on testnet it is free.",
        fix: "onboarding",
      }
    case "NO_TRUSTLINE":
      return {
        title: `Your wallet cannot hold ${asset.code} yet`,
        description: `Enable ${asset.code} in wallet setup, then come back.`,
        fix: "onboarding",
      }
    case "NO_USDC":
      return {
        title: `Not enough ${asset.code}`,
        description: `This order needs ${asset.amount} ${asset.code} and your wallet has ${asset.balance}. Get test ${asset.code} from Circle's faucet, then check again.`,
        fix: "faucet",
      }
  }
}

/** The answers of `POST /deposit` and of the submit route, by code (custody-api.md). */
const BY_CODE: Readonly<Record<string, DepositProblem>> = {
  ESCROW_UNAVAILABLE: {
    title: "Deposits are not available right now",
    description:
      "Trustless Work did not answer, or the platform's escrow is not set up. Nothing was sent. Try again in a few minutes.",
    fix: "retry",
  },
  BUYER_TRUSTLINE_MISSING: {
    title: "The buyer's wallet cannot receive it yet",
    description:
      "The buyer has to enable the asset in wallet setup before you can create the escrow. Nothing was sent. Try again once they have.",
    fix: "retry",
  },
  STELLAR_UNAVAILABLE: {
    title: "The Stellar network did not answer",
    description:
      "Your wallet could not be checked. Nothing was sent. Try again.",
    fix: "retry",
  },
  WALLET_NOT_READY: {
    title: "Your wallet is not ready for this deposit",
    description: "Nothing was sent. The messages below say what is missing.",
    fix: "reload",
  },
  TRANSACTION_IN_FLIGHT: {
    title: "A transaction is already on its way",
    description: "Wait for it to be confirmed. Nothing new was prepared.",
    fix: "reload",
  },
  DEPOSIT_SENT: {
    title: "Your deposit was already sent",
    description: "The app is checking it. Nothing new was prepared.",
    fix: "reload",
  },
  DEPOSIT_STEP_CHANGED: {
    title: "The deposit moved on meanwhile",
    description: "Nothing was sent. The page shows the current step.",
    fix: "reload",
  },
  ESCROW_ROLES_INVALID: {
    title: "This escrow cannot be created",
    description:
      "Two of its roles would share one wallet. Nothing was sent, and the platform was alerted. Do not try again until it is fixed.",
    fix: null,
  },
  ESCROW_CONFIG_REJECTED: {
    title: "Trustless Work refused this escrow",
    description:
      "The platform's escrow settings were not accepted. Nothing was sent, and the platform was alerted.",
    fix: null,
  },
  TRANSITION_NOT_ALLOWED: {
    title: "This order cannot take a deposit now",
    description: "Nothing was sent. The page shows where the order stands.",
    fix: "reload",
  },
  DEADLINE_PASSED: {
    title: "The time to deposit is over",
    description: "Nothing was sent. The order can only be cancelled now.",
    fix: "reload",
  },
  SETTLEMENT_PENDING: {
    title: "The order is being cancelled",
    description: "Nothing was sent.",
    fix: "reload",
  },
  ACTOR_NOT_ALLOWED: {
    title: "Only the seller can deposit",
    description:
      "The wallet connected in this browser is not the one you signed in with. Nothing was sent. Sign in again with the seller's wallet.",
    fix: null,
  },
  XDR_MISMATCH: {
    title: "Your wallet returned a different transaction",
    description:
      "It is not the one prepared for this order, or another wallet signed it. Nothing was sent. Try again with the wallet you signed in with.",
    fix: "retry",
  },
  TRANSACTION_EXPIRED: {
    title: "The approval took too long",
    description:
      "A prepared transaction is valid for 5 minutes. Nothing was sent. Start again and approve it in time.",
    fix: "retry",
  },
  ALREADY_SUBMITTED: {
    title: "This transaction was already sent",
    description: "The page follows it now. Do not approve it again.",
    fix: "reload",
  },
  ORDER_NOT_FOUND: {
    title: "This order is not available",
    description: "Reload the page.",
    fix: "reload",
  },
  UNAUTHENTICATED: {
    title: "Your session ended",
    description: "Sign in again. Nothing was sent.",
    fix: null,
  },
}

const UNKNOWN_PROBLEM: DepositProblem = {
  title: "The server did not accept it",
  description: "Nothing was sent. Try again.",
  fix: "retry",
}

/** The server answered with a refusal: nothing happened, and the code says why. */
export function describeDepositError(error: unknown): DepositProblem {
  const code = error instanceof HttpError ? error.code : undefined
  return BY_CODE[code ?? ""] ?? UNKNOWN_PROBLEM
}

/**
 * The answer was lost (connection, server error, an unreadable answer): the transaction may have been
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

/** `GET /deposit` answers 503 only when the escrow settings are missing (custody-api.md). */
export const NOT_CONFIGURED: DepositText = {
  title: "Deposits are not set up on this platform",
  description:
    "Its escrow settings are missing, so no escrow can be created. The operator has to add them (docs/guides/setup.md). The rest of the order works.",
}

export const UNKNOWN_SEND: DepositText = {
  title: "We could not confirm it was sent",
  description:
    "The connection dropped before the server answered. The page is reading where the deposit stands; you will not be asked to approve it again blindly.",
}

export const UNSENT_AFTER_ALL: DepositText = {
  title: "Your approval did not reach the server",
  description:
    "The transaction you approved was not sent. Send the same approval again; no new approval is needed.",
}

export const RATE_LIMITED: DepositText = {
  title: "Trustless Work is busy",
  description:
    "Your approval is kept. Send it again in a moment; no new approval is needed.",
}

export const NO_WALLET: DepositProblem = {
  title: "Connect your wallet to approve",
  description:
    "Your wallet is not connected in this browser. Nothing was sent. Connect it at the top of the page, then try again.",
  fix: "retry",
}

/** The wallet kit has no codes; this is its rejection text (CV-16). */
const REJECTED = /user rejected|rejected this transaction|cancel|closed/i

export function describeSignError(error: unknown): DepositProblem {
  const text = error instanceof Error ? error.message : String(error)
  return REJECTED.test(text)
    ? {
        title: "You declined in your wallet",
        description: "Nothing was sent. Approve again when you are ready.",
        fix: "retry",
      }
    : {
        title: "Your wallet did not approve it",
        description:
          "Nothing was sent. Try again; if it happens again, reload the page.",
        fix: "retry",
      }
}

/** A transaction that ended without landing: nothing moved, and a new approval is possible. */
export function endedText(
  action: string,
  status: "FAILED" | "EXPIRED",
  errorCode: string | null
): DepositText {
  const what = action === "DEPLOY" ? "creation of the escrow" : "deposit"
  if (status === "EXPIRED") {
    return {
      title: `Your last approval expired`,
      description: `The ${what} did not reach the network in time. Nothing moved. Approve it again.`,
    }
  }
  return {
    title: `The ${what} failed on the network`,
    description: `Nothing moved${action === "FUND" ? ": the funds are still in your wallet" : ""}. Approve it again.${errorCode ? ` Code: ${errorCode}.` : ""}`,
  }
}

/** Sent, and Trustless Work reported a problem; the page keeps confirming (custody-api.md). */
export function sendProblemText(errorCode: string): DepositText {
  return {
    title: "Trustless Work reported a problem",
    description: `Code: ${errorCode}. The page keeps checking whether it lands. If it does not, you can approve a new one once it expires, within a few minutes.`,
  }
}

const PENDING: Readonly<Partial<Record<DepositCheckReason, string>>> = {
  NOT_INDEXED: "Trustless Work has not seen the deposit yet.",
  BALANCE_SHORT: "The escrow balance does not cover the order yet.",
  SELLER_DEPOSITS_SHORT:
    "Your deposits to the escrow do not cover the order yet.",
  DEPOSITS_TRUNCATED:
    "The escrow has too many transfers to read at once; the check goes on.",
  UNREADABLE: "Trustless Work did not answer; the check goes on.",
}

const FAILED: Readonly<Partial<Record<DepositCheckReason, string>>> = {
  CONTRACT_MISMATCH: "The escrow on the network is not the one recorded.",
  ANOMALIES: "Trustless Work flagged the escrow.",
  WRONG_TYPE: "The escrow is not of the expected type.",
  ENGAGEMENT_MISMATCH: "The escrow belongs to another order.",
  CONFIG_MISMATCH:
    "The escrow's roles, amount or fees are not the ones of this order.",
  DISPUTED_OR_RELEASED: "The escrow was already disputed or released.",
}

export function checkText(
  result: "pending" | "failed",
  reason: DepositCheckReason
): DepositText {
  if (result === "pending") {
    return {
      title: "Still confirming",
      description: `${PENDING[reason] ?? "The check goes on."} This can take a minute. Nothing to do.`,
    }
  }
  return {
    title: "The deposit did not pass the checks",
    description: `${FAILED[reason] ?? "The escrow does not match this order."} Do not deposit again. The order waits for its deadline, and the platform was alerted.`,
  }
}

/**
 * OD-B17, OD-B22, OD-B23, OD-B26 (FR-020, FR-041): an excess is returned minus its fees, from the minimum and within
 * the watch window, and the seller is told before depositing. The app always deposits the exact
 * amount; this is about transfers sent from outside it.
 */
export function excessText(order: {
  assetCode: string
  protocolFeePercent: string
  platformFeePercent: string
}): string {
  return `Deposit only through this page: it sends exactly the order's amount. Anything sent to the escrow on top of it comes back to you after the order ends, minus the ${order.protocolFeePercent} % Trustless Work fee and the ${order.platformFeePercent} % platform fee on that extra amount. Only an extra of at least ${MIN_EXCESS} ${order.assetCode} that arrives within ${EXCESS_WATCH_DAYS} days after the order is completed or cancelled comes back on its own; anything smaller or later stays in the escrow.`
}
