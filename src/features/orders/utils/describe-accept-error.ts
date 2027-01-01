import {
  describeRequestError,
  type ErrorText,
} from "@/helpers/request-error.helper"

const SMALLER: ErrorText = {
  title: "This offer has less left",
  description:
    "Somebody accepted it before you. Close this window to see what is left.",
}
const GONE: ErrorText = {
  title: "This offer is no longer available",
  description: "Close this window and choose another one.",
}

const BY_CODE: Readonly<Record<string, ErrorText>> = {
  NOT_ENOUGH_LIQUIDITY: SMALLER,
  OFFER_SOLD_OUT: GONE,
  OFFER_NOT_FOUND: GONE,
  OFFER_WITHDRAWN: GONE,
  OFFER_UNAVAILABLE: GONE,
  PAYMENT_METHOD_UNAVAILABLE: GONE,
  BUYER_PAUSED: {
    title: "You cannot buy for now",
    description:
      "You cancelled or let time run out on 3 orders in 24 hours. You can buy again later.",
  },
  OWN_OFFER: {
    title: "This offer is yours",
    description: "Somebody else has to accept it.",
  },
  ARBITER_CANNOT_TRADE: {
    title: "The arbiter cannot trade",
    description: "Use another account.",
  },
  PAYMENT_ACCOUNT_UNAVAILABLE: {
    title: "The payment account cannot be used",
    description: "It was archived. Choose another account or another offer.",
  },
  BUYER_TRUSTLINE_MISSING: {
    title: "The wallet of the buyer cannot receive this asset",
    description: "The buyer has to add the trustline first.",
  },
  FEES_CHANGED: {
    title: "The platform fee changed",
    description: "Reload the page to see the new one before you accept.",
  },
  IDEMPOTENCY_KEY_REUSED: {
    title: "Your first try did create an order",
    description: "It has other values. Look at it in Orders before you go on.",
  },
  STELLAR_UNAVAILABLE: {
    title: "The Stellar network did not answer",
    description: "No order was created. Try again in a moment.",
  },
  VALIDATION_FAILED: {
    title: "The server did not accept this order",
    description: "Check the amount and try again.",
  },
}

export function describeAcceptError(error: unknown): ErrorText {
  return describeRequestError(error, BY_CODE)
}
