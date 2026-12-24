import { Chip } from "@/components/ui/chip"
import type { OrderState } from "@/domain/order"

import { STATE_LABELS } from "../utils/order-text"

const DOTS = {
  CREATED: "muted-outline",
  IN_CUSTODY: "primary-outline",
  PAYMENT_MARKED: "primary",
  IN_DISPUTE: "destructive",
  COMPLETED: "foreground",
  CANCELLED: "muted",
} as const satisfies Record<OrderState, string>

export const OrderStatusChip = ({ state }: { state: OrderState }) => (
  <Chip dot={DOTS[state]}>{STATE_LABELS[state]}</Chip>
)
