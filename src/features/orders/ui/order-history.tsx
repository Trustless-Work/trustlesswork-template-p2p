import { TextLink } from "@/components/shared/text-link"
import { Card } from "@/components/ui/card"
import { transactionUrl } from "@/helpers/stellar.helper"

import type { OrderDetail } from "../schemas/order-response.schema"
import { ACTOR_LABELS, REASON_LABELS } from "../utils/order-text"

const timeFormat = new Intl.DateTimeFormat("en", {
  dateStyle: "medium",
  timeStyle: "medium",
})

/** Every change of the order: who, when and with which transaction (BR-16). */
export const OrderHistory = ({
  order: { history, role },
}: {
  order: OrderDetail
}) => (
  <Card>
    <h2 className="label-mono text-muted-foreground">History</h2>
    <ol className="flex flex-col divide-y">
      {history.map(({ sequence, reason, actorRole, createdAt, txHash }) => (
        <li
          key={sequence}
          className="flex flex-col items-start gap-1 py-4 first:pt-0 last:pb-0"
        >
          <p className="text-sm font-medium">{REASON_LABELS[reason]}</p>
          <p className="text-sm text-muted-foreground">
            {ACTOR_LABELS[actorRole]}
            {actorRole === role && " (you)"} ·{" "}
            <time dateTime={createdAt} className="font-mono text-xs">
              {timeFormat.format(new Date(createdAt))}
            </time>
          </p>
          {txHash && (
            <TextLink href={transactionUrl(txHash)}>View transaction</TextLink>
          )}
        </li>
      ))}
    </ol>
  </Card>
)
