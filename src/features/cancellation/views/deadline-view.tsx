"use client"

import { useCancellationOrder } from "../hooks/use-cancellation-order"
import { DeadlineNotice } from "../ui/deadline-notice"

/** What happens when the current step's time ends, for the order the room reads. */
export const DeadlineView = ({ orderId }: { orderId: string }) => {
  const order = useCancellationOrder(orderId)
  return order && <DeadlineNotice {...order} />
}
