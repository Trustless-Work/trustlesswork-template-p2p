import {
  describeRequestError,
  type ErrorText,
} from "@/helpers/request-error.helper"

/** Contract §1. Never the server's message itself. */
const BY_CODE: Readonly<Record<string, ErrorText>> = {
  ORDER_NOT_FOUND: {
    title: "This order cannot be found",
    description: "Only its buyer and its seller can cancel it.",
  },
  ACTOR_NOT_ALLOWED: {
    title: "You cannot cancel this order now",
    description:
      "Once the deposit is in custody, only the buyer can cancel. You can wait for the payment or for the time limit.",
  },
  TRANSITION_NOT_ALLOWED: {
    title: "This order can no longer be cancelled",
    description: "It moved on meanwhile. Close this window to see where it is.",
  },
  DECLARATION_MISSING: {
    title: "The declaration is missing",
    description:
      "Tick the box to declare that you have not sent any money, then try again.",
  },
  DEADLINE_PASSED: {
    title: "The time of this step is over",
    description:
      "The platform is closing the order. Close this window to follow it.",
  },
  TRANSACTION_IN_FLIGHT: {
    title: "A transaction of this order is on its way",
    description:
      "A deposit or a payment notice was sent and the network has not confirmed it yet. Try again when it ends.",
  },
  SETTLEMENT_PENDING: {
    title: "This order is already being closed",
    description: "Close this window to follow it.",
  },
  ORDER_ON_HOLD: {
    title: "This order is on hold for review",
    description: "Nothing can be done on it until an operator lifts the hold.",
  },
  SETTLEMENT_UNAVAILABLE: {
    title: "Cancellation is unavailable right now",
    description:
      "The platform cannot return funds at the moment. Nothing changed; try again later.",
  },
}

export function describeCancelError(error: unknown): ErrorText {
  return describeRequestError(error, BY_CODE)
}
