"use client"

import { LoadError } from "@/components/shared/load-error"
import { Skeleton } from "@/components/ui/skeleton"
import { DETAILS_STATES } from "@/domain/payment-details"
import { useTimeLeft } from "@/hooks/use-time-left"

import { usePaymentDetails } from "../hooks/use-payment-details"
import { usePaymentOrder } from "../hooks/use-payment-order"
import type { PaymentOrder, SignedAction } from "../schemas/payment.schema"
import { MarkPaidFlow } from "../ui/mark-paid-flow"
import { PaymentDetailsCard } from "../ui/payment-details-card"
import { ReceivedAccount } from "../ui/received-account"
import { ReleaseFlow } from "../ui/release-flow"
import { SellerWaiting } from "../ui/seller-waiting"
import { TradeResult } from "../ui/trade-result"

/** A party of an open order after the deposit (OD-B21); never the arbiter, never in `CREATED`. */
export function showsDetails({ role, state }: PaymentOrder): boolean {
  return (
    role !== "arbiter" && DETAILS_STATES.some((allowed) => allowed === state)
  )
}

/**
 * A cancelled order whose move to `CANCELLED` has a transaction: the return of its USDC (F-06). The
 * server also answers a `result`, with no amounts, for one that never had a return.
 */
export const hasReturn = ({ history }: PaymentOrder) =>
  (history.find(({ toState }) => toState === "CANCELLED")?.txHash ?? null) !==
  null

/** Mirrors the rows of the details (SKELETONS.mdc). */
const DetailsSkeleton = () => (
  <div className="flex flex-col gap-4" aria-hidden>
    <Skeleton className="h-4 w-40" />
    <div className="flex flex-col gap-3 rounded-control border p-4">
      {Array.from({ length: 3 }).map((_, index) => (
        <div key={index} className="flex flex-col gap-1">
          <Skeleton className="h-3 w-20" />
          <Skeleton className="h-4 w-56 max-w-full" />
        </div>
      ))}
    </div>
  </div>
)

interface PaymentViewProps {
  orderId: string
  /** The payment receipts of the evidence feature: the page composes them. */
  receipts: React.ReactNode
  /** The last-minutes warning of the cancellation feature (FR-042), above *I have paid*. */
  warning?: React.ReactNode
}

/**
 * The payment area of the order room (#73): what the buyer pays and signs, what the seller checks
 * and releases, and the result at the end. It follows the order the room reads; the state changes
 * only when the server answers it.
 */
export const PaymentView = ({
  orderId,
  receipts,
  warning,
}: PaymentViewProps) => {
  const order = usePaymentOrder(orderId)
  const isAllowed = order !== null && showsDetails(order)
  const details = usePaymentDetails(orderId, isAllowed)
  const left = useTimeLeft({
    deadlineAt: order?.deadlineAt ?? null,
    clockOffset: order?.clockOffset ?? 0,
  })

  if (!order) return null
  if (order.state === "COMPLETED") {
    return <TradeResult orderId={orderId} assetCode={order.assetCode} />
  }
  if (order.state === "CANCELLED") {
    // Only a cancellation that returned funds has rows to wait for; the others never will.
    return hasReturn(order) ? (
      <TradeResult
        orderId={orderId}
        assetCode={order.assetCode}
        kind="return"
      />
    ) : null
  }
  if (!isAllowed) return null

  const isBuyer = order.role === "buyer"
  const isOpen = left !== 0
  const can = (action: string) => isOpen && order.actions.includes(action)
  const account = details.data ? (
    <ReceivedAccount details={details.data} />
  ) : details.error ? (
    <LoadError
      what="the payment details"
      isRetrying={details.isFetching}
      onRetry={details.refetch}
    />
  ) : (
    <DetailsSkeleton />
  )

  // Nothing to sign on a held order, or one being cancelled: the account stays readable.
  const isActive = !order.isHeld && !order.isSettling
  // Unless one of the caller's own is already on its way: it is still followed to its end.
  const isFollowing = (action: SignedAction) =>
    order.inFlight?.action === action
  const inFlightId = order.inFlight?.id ?? null
  if (
    !isBuyer &&
    order.state === "PAYMENT_MARKED" &&
    (isActive || isFollowing("APPROVE_AND_RELEASE"))
  ) {
    return (
      <ReleaseFlow
        orderId={orderId}
        assetAmount={order.assetAmount}
        assetCode={order.assetCode}
        canRelease={can("SELLER_CONFIRMATION")}
        inFlightId={inFlightId}
        account={account}
        receipts={receipts}
      />
    )
  }
  if (!details.data) return account
  if (!isBuyer) {
    // While funds return the buyer no longer pays: only where the money would have arrived.
    return order.state === "IN_CUSTODY" && !order.isSettling ? (
      <SellerWaiting details={details.data} />
    ) : (
      account
    )
  }

  const isPaying = order.state === "IN_CUSTODY"
  return (
    <div className="flex flex-col gap-6">
      <PaymentDetailsCard
        details={details.data}
        clockOffset={order.clockOffset}
        // Not while held (no limit acts) nor while closing: the buyer must not pay then.
        showsTimeLeft={isPaying && isActive}
        // While funds return or once the time is over, these are only the seller's details.
        isPayable={!isPaying || (!order.isSettling && isOpen)}
      />
      {isPaying && (isActive || isFollowing("MARK_PAID")) && (
        <div className="border-t pt-6">
          <MarkPaidFlow
            orderId={orderId}
            assetCode={order.assetCode}
            canMark={can("PAYMENT_NOTICE")}
            inFlightId={inFlightId}
            receipts={receipts}
            warning={warning}
          />
        </div>
      )}
    </div>
  )
}
