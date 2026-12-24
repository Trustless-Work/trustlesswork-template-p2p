"use client"

import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Chip } from "@/components/ui/chip"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { amountText, methodsText } from "@/helpers/trade-text.helper"

import type { Offer } from "../schemas/offer-response.schema"
import { limitsText } from "../utils/offer-text"

export const MARKET_COLUMNS = [
  "Trader",
  "Price",
  "Limits",
  "Available",
  "Payment methods",
  "Time to pay",
]

const Trader = ({ offer: { author, isOwn } }: { offer: Offer }) => (
  <div className="flex min-w-0 flex-col items-start gap-1">
    {author.displayName && (
      <span className="font-medium break-words">{author.displayName}</span>
    )}
    <span className="font-mono text-xs text-muted-foreground">
      {author.shortAddress}
    </span>
    {isOwn && <Chip>Your offer</Chip>}
  </div>
)

type AcceptOffer = (offer: Offer) => void

const AcceptButton = ({
  offer,
  onAccept,
}: {
  offer: Offer
  onAccept: AcceptOffer
}) => {
  const { author, assetCode, price, fiatCurrency } = offer
  if (offer.isOwn) return null
  const verb = offer.direction === "SELL" ? "Buy" : "Sell"
  const trader = author.displayName ?? author.shortAddress

  return (
    <Button
      variant="outline"
      size="sm"
      aria-label={`${verb} ${assetCode}: ${trader}, ${amountText(price, fiatCurrency)}`}
      onClick={() => onAccept(offer)}
    >
      {verb}
    </Button>
  )
}

const MarketCard = ({
  offer,
  onAccept,
}: {
  offer: Offer
  onAccept?: AcceptOffer
}) => {
  const { price, fiatCurrency, availableAmount, assetCode } = offer
  const details = [
    { label: "Limits", value: limitsText(offer), isData: true },
    {
      label: "Available",
      value: amountText(availableAmount, assetCode),
      isData: true,
    },
    { label: "Payment methods", value: methodsText(offer.methodCodes) },
    {
      label: "Time to pay",
      value: `${offer.paymentWindowMinutes} min`,
      isData: true,
    },
  ]

  return (
    <Card>
      <div className="flex items-start justify-between gap-3">
        <Trader offer={offer} />
        <p className="shrink-0 font-mono font-medium">
          {amountText(price, fiatCurrency)}
        </p>
      </div>
      <dl className="grid grid-cols-2 gap-4">
        {details.map(({ label, value, isData }) => (
          <div key={label} className="flex min-w-0 flex-col gap-1">
            <dt className="label-mono text-muted-foreground">{label}</dt>
            <dd className={isData ? "font-mono text-sm" : "text-sm"}>
              {value}
            </dd>
          </div>
        ))}
      </dl>
      {onAccept && <AcceptButton offer={offer} onAccept={onAccept} />}
    </Card>
  )
}

/** Cards on a phone and a table from `md`, with the same data. */
export const MarketList = ({
  offers,
  onAccept,
}: {
  offers: readonly Offer[]
  onAccept?: AcceptOffer
}) => (
  <>
    <ul className="flex flex-col gap-4 md:hidden">
      {offers.map((offer) => (
        <li key={offer.id}>
          <MarketCard offer={offer} onAccept={onAccept} />
        </li>
      ))}
    </ul>
    <Card className="hidden p-0 md:block">
      <Table>
        <TableHeader>
          <TableRow>
            {MARKET_COLUMNS.map((column) => (
              <TableHead key={column}>{column}</TableHead>
            ))}
            {onAccept && (
              <TableHead>
                <span className="sr-only">Accept</span>
              </TableHead>
            )}
          </TableRow>
        </TableHeader>
        <TableBody>
          {offers.map((offer) => (
            <TableRow key={offer.id}>
              <TableCell>
                <Trader offer={offer} />
              </TableCell>
              <TableCell className="font-mono font-medium whitespace-nowrap">
                {amountText(offer.price, offer.fiatCurrency)}
              </TableCell>
              <TableCell className="font-mono">{limitsText(offer)}</TableCell>
              <TableCell className="font-mono">
                {amountText(offer.availableAmount, offer.assetCode)}
              </TableCell>
              <TableCell>{methodsText(offer.methodCodes)}</TableCell>
              <TableCell className="font-mono whitespace-nowrap">
                {offer.paymentWindowMinutes} min
              </TableCell>
              {onAccept && (
                <TableCell className="text-end">
                  <AcceptButton offer={offer} onAccept={onAccept} />
                </TableCell>
              )}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Card>
  </>
)
