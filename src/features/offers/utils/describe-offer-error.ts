import {
  describeRequestError,
  type ErrorText,
} from "@/helpers/request-error.helper"

const BY_CODE: Readonly<Record<string, ErrorText>> = {
  ARBITER_CANNOT_TRADE: {
    title: "The arbiter cannot publish offers",
    description: "Use another account to trade.",
  },
  OFFER_NOT_FOUND: {
    title: "This offer does not exist",
    description: "Reload the page to see your offers.",
  },
  PAYMENT_ACCOUNT_UNAVAILABLE: {
    title: "One of your accounts cannot be used",
    description:
      "It was archived, maybe in another tab. Choose the payment methods again.",
  },
  VALIDATION_FAILED: {
    title: "The server did not accept this offer",
    description: "Check every field and try again.",
  },
}

export function describeOfferError(error: unknown): ErrorText {
  return describeRequestError(error, BY_CODE)
}
