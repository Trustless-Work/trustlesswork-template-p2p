"use client"

import { Invoice01Icon } from "@hugeicons/core-free-icons"
import { useRouter } from "next/navigation"

import { LoadError } from "@/components/shared/load-error"
import { NoData } from "@/components/shared/no-data"
import { Card } from "@/components/ui/card"
import { DETAILS_STATES } from "@/domain/payment-details"
import { amountText } from "@/helpers/trade-text.helper"
import { HttpError } from "@/lib/http"

import { useOrder } from "../hooks/use-orders"
import { NextStep } from "../ui/next-step"
import { OrderConditions } from "../ui/order-conditions"
import { OrderHistory } from "../ui/order-history"
import { OrderRoomSkeleton } from "../ui/order-room-skeleton"
import { OrderStatusChip } from "../ui/order-status-chip"
import type { OrderDetail } from "../schemas/order-response.schema"

const VERBS = { buyer: "Buy", seller: "Sell", arbiter: "Dispute over" }

interface OrderRoomViewProps {
  id: string
  /** Of other features: the page puts them here. */
  custody: React.ReactNode
  payment: React.ReactNode
  chat: React.ReactNode
  escrow: React.ReactNode
  evidence: React.ReactNode
  /** Of the cancellation feature: what happens when the time ends, and *Cancel*. */
  deadline?: React.ReactNode
  cancel?: React.ReactNode
}

/** Where the payment area goes: the parties after the deposit, and everyone at the end. */
function paymentTitleOf({ state, role, history }: OrderDetail): string | null {
  if (state === "COMPLETED") return "Result"
  // A cancelled order shows the result of its return, when it had one (F-06).
  if (state === "CANCELLED") {
    const cancelled = history.find(({ toState }) => toState === "CANCELLED")
    return cancelled?.txHash ? "Result" : null
  }
  const isOpen = DETAILS_STATES.some((allowed) => allowed === state)
  return isOpen && role !== "arbiter" ? "Payment" : null
}

const Area = ({
  title,
  children,
}: {
  title: string
  children: React.ReactNode
}) => (
  <Card>
    <h2 className="label-mono text-muted-foreground">{title}</h2>
    {children}
  </Card>
)

export const OrderRoomView = ({
  id,
  custody,
  payment,
  chat,
  escrow,
  evidence,
  deadline,
  cancel,
}: OrderRoomViewProps) => {
  const router = useRouter()
  const { data: order, error, isFetching, refetch } = useOrder(id)

  if (error instanceof HttpError && error.kind === "not_found") {
    return (
      <>
        <h1 className="headline text-2xl">Order</h1>
        <NoData
          icon={Invoice01Icon}
          title="This order does not exist"
          description="Only its buyer and its seller can open an order."
          actionLabel="Go to my orders"
          onAction={() => router.push("/orders")}
        />
      </>
    )
  }
  if (!order) {
    return error ? (
      <>
        <h1 className="headline text-2xl">Order</h1>
        <LoadError
          what="this order"
          isRetrying={isFetching}
          onRetry={refetch}
        />
      </>
    ) : (
      <OrderRoomSkeleton />
    )
  }

  const paymentTitle = paymentTitleOf(order)

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="headline text-2xl">
          {VERBS[order.role]} {amountText(order.assetAmount, order.assetCode)}
        </h1>
        <OrderStatusChip state={order.state} />
      </div>
      {error && (
        <LoadError
          what="the latest changes"
          isRetrying={isFetching}
          onRetry={refetch}
        />
      )}
      <div className="grid items-start gap-6 lg:grid-cols-5">
        <div className="flex min-w-0 flex-col gap-6 lg:col-span-3">
          <NextStep order={order} deadline={deadline} cancel={cancel} />
          {/* No deposit once a cancellation is accepted (FR-011). */}
          {order.state === "CREATED" &&
            order.role !== "arbiter" &&
            !order.isSettling && <Area title="Deposit">{custody}</Area>}
          {paymentTitle && <Area title={paymentTitle}>{payment}</Area>}
          <Area title="Chat">{chat}</Area>
          <Area title="Evidence">{evidence}</Area>
          <OrderHistory order={order} />
        </div>
        <div className="flex min-w-0 flex-col gap-6 lg:col-span-2">
          <OrderConditions order={order} />
          <Area title="Escrow">{escrow}</Area>
        </div>
      </div>
    </div>
  )
}
