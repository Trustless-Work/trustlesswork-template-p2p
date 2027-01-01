"use client"

import { CopyButton } from "@/components/shared/copy-button"
import { TimeLeft } from "@/components/shared/time-left"
import { formatAmount } from "@/domain/money"
import type { DecimalAmount } from "@/types"

import type { PaymentDetails } from "../schemas/payment.schema"

interface Row {
  readonly label: string
  readonly value: string
  /** What the copy button copies, when it differs from what is shown. */
  readonly copy?: string
}

/** Names and values with a copy button each; the values are data, in mono. */
export const CopyRows = ({ rows }: { rows: readonly Row[] }) => (
  <dl className="flex flex-col divide-y">
    {rows.map(({ label, value, copy }) => (
      <div
        key={label}
        className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0"
      >
        <dt className="label-mono text-muted-foreground">{label}</dt>
        <dd className="flex items-center justify-between gap-3">
          <span className="min-w-0 font-mono text-sm break-all">{value}</span>
          <CopyButton text={copy ?? value} label={label} />
        </dd>
      </div>
    ))}
  </dl>
)

export function detailRows(details: PaymentDetails): Row[] {
  const amount = formatAmount(details.fiatAmount as DecimalAmount)
  return [
    ...details.fields.map(({ label, value }) => ({ label, value })),
    {
      label: "Amount",
      value: `${amount} ${details.fiatCurrency}`,
      copy: amount,
    },
    { label: "Reference", value: details.reference },
  ]
}

interface PaymentDetailsCardProps {
  details: PaymentDetails
  /** From the room's reading of the order: the countdown follows the server's clock. */
  clockOffset: number
  /** Only while the buyer can still pay. */
  showsTimeLeft: boolean
  /** False while funds return or after the time to pay: the details stay readable (OD-B21). */
  isPayable?: boolean
}

/**
 * Where and how much the buyer pays (FR-005): the seller's account frozen in the order, the exact
 * amount and the reference, each with a copy button, and the time left by the server's deadline.
 */
export const PaymentDetailsCard = ({
  details,
  clockOffset,
  showsTimeLeft,
  isPayable = true,
}: PaymentDetailsCardProps) => (
  <div className="flex flex-col gap-4">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="flex flex-col gap-1">
        {isPayable ? (
          <>
            <h3 className="font-medium">Pay by {details.methodLabel}</h3>
            <p className="text-sm text-muted-foreground">
              Outside this app, from your own account. Write the reference in
              the transfer so the seller can find it.
            </p>
          </>
        ) : (
          <>
            <h3 className="font-medium">
              The seller&apos;s {details.methodLabel} details
            </h3>
            <p className="text-sm text-muted-foreground">
              Do not pay now: the order is being closed. They stay here for
              reference only.
            </p>
          </>
        )}
      </div>
      {showsTimeLeft && details.paymentDeadlineAt && (
        <p className="text-sm">
          <span className="text-muted-foreground">Time left to pay </span>
          <TimeLeft
            deadlineAt={details.paymentDeadlineAt}
            clockOffset={clockOffset}
          />
        </p>
      )}
    </div>
    <div className="rounded-control border p-4">
      <CopyRows rows={detailRows(details)} />
    </div>
  </div>
)
