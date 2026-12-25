import type { Actor, OrderState } from "@/domain/order"
import type { OrderAction } from "@/domain/order-state-machine"
import { amountText, methodsText } from "@/helpers/trade-text.helper"

import type { OrderDetail } from "../schemas/order-response.schema"

export interface StepText {
  readonly title: string
  readonly description: string
}

export const STATE_LABELS: Readonly<Record<OrderState, string>> = {
  CREATED: "Awaiting deposit",
  IN_CUSTODY: "In custody",
  PAYMENT_MARKED: "Payment marked",
  IN_DISPUTE: "In dispute",
  COMPLETED: "Completed",
  CANCELLED: "Cancelled",
}

export const REASON_LABELS: Readonly<
  Record<OrderAction | "OFFER_ACCEPTED", string>
> = {
  OFFER_ACCEPTED: "Offer accepted",
  DEPOSIT_VERIFIED: "Deposit verified in escrow",
  PAYMENT_NOTICE: "Marked as paid",
  SELLER_CONFIRMATION: "Payment confirmed and escrow released",
  BUYER_CANCELLATION: "Cancelled by the buyer",
  SELLER_CANCELLATION: "Cancelled by the seller",
  DEPOSIT_TIMEOUT: "Cancelled: no deposit in time",
  PAYMENT_TIMEOUT: "Cancelled: no payment in time",
  CONFIRMATION_TIMEOUT: "Sent to dispute: no confirmation in time",
  PARTY_DISPUTE: "Dispute opened",
  ARBITER_FOR_BUYER: "Decided for the buyer",
  ARBITER_FOR_SELLER: "Decided for the seller",
}

export const ACTOR_LABELS: Readonly<Record<Actor, string>> = {
  buyer: "Buyer",
  seller: "Seller",
  arbiter: "Arbiter",
  platform: "Platform",
}

/**
 * The actions not built yet, and the feature that builds them. The deposit, *I have paid* and
 * *Confirm and release* are the room's custody and payment areas.
 */
export const ACTIONS: Readonly<
  Partial<Record<OrderAction, { readonly label: string; feature: string }>>
> = {
  BUYER_CANCELLATION: { label: "Cancel", feature: "F-06" },
  SELLER_CANCELLATION: { label: "Cancel", feature: "F-06" },
  PARTY_DISPUTE: { label: "Open dispute", feature: "F-07" },
  ARBITER_FOR_BUYER: { label: "Decide for the buyer", feature: "F-07" },
  ARBITER_FOR_SELLER: { label: "Decide for the seller", feature: "F-07" },
}

const OVERDUE: Readonly<Partial<Record<OrderState, StepText>>> = {
  CREATED: {
    title: "The time to deposit is over",
    description: "The order can only be cancelled now.",
  },
  IN_CUSTODY: {
    title: "The time to pay is over",
    description:
      "The order can only be cancelled or disputed now. Do not pay any more.",
  },
  PAYMENT_MARKED: {
    title: "The time to confirm is over",
    description: "The order goes to the arbiter, who decides with evidence.",
  },
}

/** What comes next for the person who looks (app-flow.md §5). */
export function describeStep(order: OrderDetail, isOverdue: boolean): StepText {
  const { state, role, assetCode, history } = order
  const isBuyer = role === "buyer"
  const asset = amountText(order.assetAmount, assetCode)
  const net = amountText(order.estimatedNetAmount, assetCode)
  const fiat = amountText(order.fiatAmount, order.fiatCurrency)
  const method = methodsText([order.paymentMethodCode])
  const hadCustody = history.some(({ toState }) => toState === "IN_CUSTODY")

  if (order.isHeld) {
    return {
      title: "On hold for review",
      description:
        "An operator is checking this order on the network. Nothing can be done on it meanwhile, and no time limit takes effect while it is held. The clock keeps running: once the hold is lifted, the usual time limits apply again. The chat and the order stay readable.",
    }
  }
  if (order.isSettling) {
    return {
      title: "The order is being cancelled",
      description: `The ${assetCode} returns to the seller, minus fees. Nothing else can happen meanwhile.`,
    }
  }
  const overdue = isOverdue && OVERDUE[state]
  if (overdue) return overdue

  switch (state) {
    case "CREATED":
      return isBuyer
        ? {
            title: "Wait for the deposit",
            description: `The seller puts ${asset} in escrow. Do not pay before that.`,
          }
        : {
            title: `Deposit ${asset}`,
            description:
              "They stay in escrow until you confirm that the payment arrived.",
          }
    case "IN_CUSTODY":
      return isBuyer
        ? {
            title: `Pay ${fiat}`,
            description: `The ${assetCode} is in escrow. Pay the seller by ${method}, outside this app, and then say that you paid.`,
          }
        : {
            title: "Wait for the payment",
            description: `The buyer pays you ${fiat} by ${method}, outside this app.`,
          }
    case "PAYMENT_MARKED":
      return isBuyer
        ? {
            title: "Wait for the confirmation",
            description: "The seller checks that your payment arrived.",
          }
        : {
            title: "Check your own account",
            description: `Confirm only if ${fiat} arrived. A receipt is not proof, and a release cannot be undone.`,
          }
    case "IN_DISPUTE":
      return role === "arbiter"
        ? {
            title: "Decide this dispute",
            description: `The ${assetCode} goes to the buyer or returns to the seller, never to both.`,
          }
        : {
            title: "Wait for the arbiter",
            description: `The ${assetCode} stays in escrow until the arbiter decides with the evidence of both.`,
          }
    case "COMPLETED":
      return {
        title: isBuyer ? "You received the escrow" : "Trade completed",
        // The amounts are the result's, from the money rows: never the estimate here.
        description: `The ${assetCode} left the escrow for the buyer, after fees. The result shows the amounts.`,
      }
    case "CANCELLED":
      return {
        title: "Order cancelled",
        description: hadCustody
          ? `About ${net} returned to the seller, after fees.`
          : `No ${assetCode} was in escrow, so there was nothing to return.`,
      }
  }
}
