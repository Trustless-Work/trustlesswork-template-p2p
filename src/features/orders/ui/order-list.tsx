"use client"

import Link from "next/link"

import { Card } from "@/components/ui/card"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { amountText, methodsText } from "@/helpers/trade-text.helper"

import type { OrderSummary } from "../schemas/order-response.schema"
import { OrderStatusChip } from "./order-status-chip"
import { TimeLeft } from "@/components/shared/time-left"

export const ORDER_COLUMNS = ["Order", "Payment", "With", "Status", "Time left"]

const Title = ({ order }: { order: OrderSummary }) => (
  <Link
    href={`/orders/${order.id}`}
    className="rounded-sm font-medium underline decoration-border underline-offset-4 outline-none hover:decoration-foreground focus-visible:ring-1 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background"
  >
    {order.role === "buyer" ? "Buy" : "Sell"}{" "}
    <span className="font-mono">
      {amountText(order.assetAmount, order.assetCode)}
    </span>
  </Link>
)

const Payment = ({ order }: { order: OrderSummary }) => (
  <div className="flex flex-col gap-1">
    <span className="font-mono text-sm">
      {amountText(order.fiatAmount, order.fiatCurrency)}
    </span>
    <span className="text-xs text-muted-foreground">
      {methodsText([order.paymentMethodCode])}
    </span>
  </div>
)

const Counterparty = ({
  order: {
    counterparty: { displayName, shortAddress },
  },
}: {
  order: OrderSummary
}) => (
  <div className="flex min-w-0 flex-col gap-1">
    {displayName && <span className="text-sm break-words">{displayName}</span>}
    <span className="font-mono text-xs text-muted-foreground">
      {shortAddress}
    </span>
  </div>
)

const OrderCard = ({ order }: { order: OrderSummary }) => {
  const details = [
    { label: "Payment", value: <Payment order={order} /> },
    { label: "With", value: <Counterparty order={order} /> },
    { label: "Time left", value: <TimeLeft {...order} /> },
  ]

  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <Title order={order} />
        <OrderStatusChip state={order.state} />
      </div>
      <dl className="grid grid-cols-2 gap-4">
        {details.map(({ label, value }) => (
          <div key={label} className="flex min-w-0 flex-col gap-1 text-sm">
            <dt className="label-mono text-muted-foreground">{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </Card>
  )
}

/** Cards on a phone and a table from `md`, with the same data. */
export const OrderList = ({
  orders,
  label,
}: {
  orders: readonly OrderSummary[]
  label: string
}) => (
  <>
    <ul aria-label={label} className="flex flex-col gap-4 md:hidden">
      {orders.map((order) => (
        <li key={order.id}>
          <OrderCard order={order} />
        </li>
      ))}
    </ul>
    <Card className="hidden p-0 md:block">
      <Table aria-label={label} className="table-fixed">
        <TableHeader>
          <TableRow>
            {ORDER_COLUMNS.map((column) => (
              <TableHead key={column}>{column}</TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {orders.map((order) => (
            <TableRow key={order.id}>
              <TableCell>
                <Title order={order} />
              </TableCell>
              <TableCell>
                <Payment order={order} />
              </TableCell>
              <TableCell>
                <Counterparty order={order} />
              </TableCell>
              <TableCell>
                <OrderStatusChip state={order.state} />
              </TableCell>
              <TableCell>
                <TimeLeft {...order} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Card>
  </>
)
