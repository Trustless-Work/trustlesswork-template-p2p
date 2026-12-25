"use client"

import { Card } from "@/components/ui/card"

import { useTimeLeft } from "@/hooks/use-time-left"
import type { OrderDetail } from "../schemas/order-response.schema"
import { ACTIONS, describeStep } from "../utils/order-text"
import { TimeLeft } from "@/components/shared/time-left"

/** The buyer paying sees the time left in the payment area (FR-005): one countdown only. */
const showsTimeLeft = (order: OrderDetail) =>
  order.deadlineAt !== null &&
  !order.isHeld &&
  !(order.role === "buyer" && order.state === "IN_CUSTODY")

export const NextStep = ({ order }: { order: OrderDetail }) => {
  const isOverdue = useTimeLeft(order) === 0
  const { title, description } = describeStep(order, isOverdue)

  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h2 className="label-mono text-muted-foreground">What comes next</h2>
        {showsTimeLeft(order) && (
          <p className="text-sm">
            <span className="text-muted-foreground">Time left </span>
            <TimeLeft {...order} />
          </p>
        )}
      </div>
      <div role="status" className="flex flex-col gap-2">
        <p className="text-lg font-medium">{title}</p>
        <p className="text-sm text-muted-foreground">{description}</p>
      </div>
      {order.actions.length > 0 && (
        <div className="flex flex-col gap-3 border-t pt-4">
          <h3 className="label-mono text-muted-foreground">You can</h3>
          <ul className="flex flex-col gap-2 text-sm">
            {order.actions.map((action) => {
              const text = ACTIONS[action]
              return (
                text && (
                  <li
                    key={action}
                    className="flex flex-wrap justify-between gap-x-4 gap-y-1"
                  >
                    <span>{text.label}</span>
                    <span className="text-muted-foreground">
                      Not built yet: feature {text.feature}
                    </span>
                  </li>
                )
              )
            })}
          </ul>
        </div>
      )}
    </Card>
  )
}
