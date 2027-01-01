"use client"

import { useState } from "react"

import { Button } from "@/components/ui/button"
import { useTimeLeft } from "@/hooks/use-time-left"

import { useCancellationOrder } from "../hooks/use-cancellation-order"
import { CancelDialog } from "../ui/cancel-dialog"

const CANCELLATIONS = ["BUYER_CANCELLATION", "SELLER_CANCELLATION"]

/**
 * *Cancel* in the order room: shown only while the server allows it (contract §4), and hidden from
 * the deadline on without waiting for the next reading (FR-028).
 */
export const CancelOrderView = ({ orderId }: { orderId: string }) => {
  const order = useCancellationOrder(orderId)
  const [isOpen, setIsOpen] = useState(false)
  const left = useTimeLeft({
    deadlineAt: order?.deadlineAt ?? null,
    clockOffset: order?.clockOffset ?? 0,
  })
  if (!order) return null

  const canCancel =
    !order.isHeld &&
    !order.isSettling &&
    left !== 0 &&
    order.actions.some((action) => CANCELLATIONS.includes(action))

  return (
    <>
      {canCancel && (
        <Button variant="outline" onClick={() => setIsOpen(true)}>
          Cancel order
        </Button>
      )}
      {/* Mounted only while open: it starts unticked each time, and an error keeps it open. */}
      {isOpen && (
        <CancelDialog order={order} onClose={() => setIsOpen(false)} />
      )}
    </>
  )
}
