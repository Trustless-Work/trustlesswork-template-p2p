import {
  describeRequestError as describe,
  type ErrorText,
} from "@/helpers/request-error.helper"

const BY_CODE: Readonly<Record<string, ErrorText>> = {
  PAYMENT_ACCOUNT_IN_USE: {
    title: "An active offer uses this account",
    description: "Withdraw the offer first, then archive the account.",
  },
  PAYMENT_ACCOUNT_NOT_FOUND: {
    title: "This account is no longer in your profile",
    description: "It was archived, maybe in another tab.",
  },
  VALIDATION_FAILED: {
    title: "The server did not accept these details",
    description: "Check every field and try again.",
  },
}

export function describeRequestError(error: unknown): ErrorText {
  return describe(error, BY_CODE)
}
