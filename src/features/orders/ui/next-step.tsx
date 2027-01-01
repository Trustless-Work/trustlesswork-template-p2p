"use client"

import { TextLink } from "@/components/shared/text-link"
import { TimeLeft } from "@/components/shared/time-left"
import { Card } from "@/components/ui/card"
import { transactionUrl } from "@/helpers/stellar.helper"
import { useTimeLeft } from "@/hooks/use-time-left"

import type { OrderDetail } from "../schemas/order-response.schema"
import { ACTIONS, describeStep } from "../utils/order-text"

/**
 * The buyer paying sees the time left in the payment area (FR-005): one countdown only. None while
 * held (no limit acts) or while the order is being closed.
 */
const showsTimeLeft = (order: OrderDetail) =>
  order.deadlineAt !== null &&
  !order.isHeld &&
  !order.isSettling &&
  !(order.role === "buyer" && order.state === "IN_CUSTODY")

const isCancellation = (action: string) =>
  action === "BUYER_CANCELLATION" || action === "SELLER_CANCELLATION"

interface NextStepProps {
  order: OrderDetail
  /** What happens when the time ends, of the cancellation feature: the page puts it here. */
  deadline?: React.ReactNode
  /** *Cancel* and its dialog, of the cancellation feature. */
  cancel?: React.ReactNode
}

export const NextStep = ({ order, deadline, cancel }: NextStepProps) => {
  const isOverdue = useTimeLeft(order) === 0
  const { title, description, txHash } = describeStep(order, isOverdue)
  // While the order is being closed nothing else can be done (FR-035); from the deadline on it
  // cannot be cancelled, even before the next reading says so (FR-028).
  const actions = order.isSettling
    ? []
    : order.actions.filter((action) => !(isOverdue && isCancellation(action)))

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
      {txHash && (
        <div>
          <TextLink href={transactionUrl(txHash)}>
            View the transaction
          </TextLink>
        </div>
      )}
      {deadline}
      {actions.length > 0 && (
        <div className="flex flex-col gap-3 border-t pt-4">
          <h3 className="label-mono text-muted-foreground">You can</h3>
          <ul className="flex flex-col gap-2 text-sm">
            {actions.map((action) => {
              const text = ACTIONS[action]
              return (
                text && (
                  <li
                    key={action}
                    className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1"
                  >
                    <span>{text.label}</span>
                    {text.feature ? (
                      <span className="text-muted-foreground">
                        Not built yet: feature {text.feature}
                      </span>
                    ) : (
                      isCancellation(action) && cancel
                    )}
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
