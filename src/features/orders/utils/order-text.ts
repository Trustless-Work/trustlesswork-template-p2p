import type { Actor, OrderState } from "@/domain/order"
import { isFinalState, type OrderAction } from "@/domain/order-state-machine"
import { amountText, methodsText } from "@/helpers/trade-text.helper"

import type { OrderDetail } from "../schemas/order-response.schema"

export interface StepText {
  readonly title: string
  readonly description: string
  /** The transaction that closed the order, linked under the text. */
  readonly txHash?: string | null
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
  PAYMENT_TIMEOUT: "Cancelled: not paid in time",
  CONFIRMATION_TIMEOUT: "In dispute: not confirmed in time",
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
 * The actions listed under the step: *Cancel* opens the cancellation's dialog; the others are not
 * built yet, with the feature that builds them. The deposit, *I have paid* and *Confirm and
 * release* are the room's custody and payment areas.
 */
export const ACTIONS: Readonly<
  Partial<
    Record<OrderAction, { readonly label: string; readonly feature?: string }>
  >
> = {
  BUYER_CANCELLATION: { label: "Cancel" },
  SELLER_CANCELLATION: { label: "Cancel" },
  PARTY_DISPUTE: { label: "Open dispute", feature: "F-07" },
  ARBITER_FOR_BUYER: { label: "Decide for the buyer", feature: "F-07" },
  ARBITER_FOR_SELLER: { label: "Decide for the seller", feature: "F-07" },
}

/** At zero (FR-033): nothing can be done any more, and the platform closes the order. */
function overdueStep(
  state: OrderState,
  isBuyer: boolean,
  assetCode: string
): StepText | null {
  switch (state) {
    case "CREATED":
      return {
        title: "The time to deposit is over",
        description:
          "The platform is closing the order: it is cancelled. Nothing can be done on it now.",
      }
    case "IN_CUSTODY":
      return {
        title: "The time to pay is over",
        description: isBuyer
          ? `The platform is closing the order: it is cancelled and the ${assetCode} returns to the seller, minus fees. Do not pay now.`
          : `The platform is closing the order: it is cancelled and your ${assetCode} returns to you, minus fees.`,
      }
    case "PAYMENT_MARKED":
      return {
        title: "The time to confirm is over",
        description:
          "The platform is sending the order to dispute. An arbiter decides with the evidence of both.",
      }
    default:
      return null
  }
}

/** Who or what cancelled it (FR-036): the last move of its history. */
const CANCELLED_TITLES: Readonly<
  Partial<Record<OrderAction | "OFFER_ACCEPTED", string>>
> = {
  BUYER_CANCELLATION: "Cancelled by the buyer",
  SELLER_CANCELLATION: "Cancelled by the seller",
  DEPOSIT_TIMEOUT: "Cancelled: no deposit in time",
  PAYMENT_TIMEOUT: "Cancelled: not paid in time",
  ARBITER_FOR_SELLER: "Cancelled by the arbiter",
}

/** What comes next for the person who looks (app-flow.md §5). */
export function describeStep(order: OrderDetail, isOverdue: boolean): StepText {
  const { state, role, assetCode, history } = order
  const isBuyer = role === "buyer"
  const asset = amountText(order.assetAmount, assetCode)
  const fiat = amountText(order.fiatAmount, order.fiatCurrency)
  const method = methodsText([order.paymentMethodCode])
  const last = history.at(-1)

  if (order.isHeld) {
    return {
      title: "On hold for review",
      description:
        "An operator is checking this order on the network. Nothing can be done on it meanwhile, and no time limit takes effect while it is held. The clock keeps running: once the hold is lifted, the usual time limits apply again. The chat and the order stay readable.",
    }
  }
  // A closed order keeps its intent in the database: it is not returning anything any more.
  if (order.isSettling && !isFinalState(state)) {
    // Before the deposit is verified there may be nothing, or only part of it, in the escrow.
    const what = state === "CREATED" ? `Any ${assetCode}` : `The ${assetCode}`
    return {
      title: "Returning funds",
      description: isBuyer
        ? `Do not pay the seller: the order is being cancelled. ${what} in escrow goes back to the seller, minus fees. Nothing else can happen on this order meanwhile.`
        : `The order is being cancelled. ${what} in escrow goes back to you, minus the Trustless Work fee and the platform fee. Nothing else can happen on this order meanwhile.`,
    }
  }
  const overdue = isOverdue && overdueStep(state, isBuyer, assetCode)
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
      if (role === "arbiter") {
        return {
          title: "Decide this dispute",
          description: `The ${assetCode} goes to the buyer or returns to the seller, never to both.`,
        }
      }
      return last?.reason === "CONFIRMATION_TIMEOUT"
        ? {
            title: "In dispute: not confirmed in time",
            description: `The seller did not confirm in time, so the platform opened a dispute. The ${assetCode} stays in escrow until the arbiter decides with the evidence of both.`,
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
    case "CANCELLED": {
      const title = (last && CANCELLED_TITLES[last.reason]) ?? "Order cancelled"
      // The return is the transaction of the last move; no amount without the money rows.
      const txHash = last?.txHash ?? null
      return {
        title,
        description: txHash
          ? `The ${assetCode} in escrow returned to the seller, minus the Trustless Work fee and the platform fee.`
          : "No funds moved. Nothing was returned from the escrow.",
        txHash,
      }
    }
  }
}
