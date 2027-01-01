"use client"

import { useCancellationOrder } from "../hooks/use-cancellation-order"
import { PayingWarning } from "../ui/paying-warning"

/** The paying buyer's last-minutes warning (FR-042), for the order the room reads. */
export const PayingWarningView = ({ orderId }: { orderId: string }) => {
  const order = useCancellationOrder(orderId)
  return order && <PayingWarning {...order} />
}
