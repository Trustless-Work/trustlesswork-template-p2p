"use client"

import { Card, CardHeader, CardLabel } from "@/components/ui/card"
import type { FeePercents } from "@/domain/money"
import type { OfferFormValues } from "@/lib/schemas/offer.schema"

import { amountText } from "../utils/offer-text"
import { summarizeOffer } from "../utils/summarize-offer"

interface OfferSummaryProps {
  offer: OfferFormValues
  assetCode: string
  fees: FeePercents
}

const Figures = ({
  rows,
}: {
  rows: ReadonlyArray<{ readonly label: string; readonly value: string }>
}) => (
  <dl className="flex flex-col gap-3">
    {rows.map(({ label, value }) => (
      <div
        key={label}
        className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1"
      >
        <dt className="text-sm text-muted-foreground">{label}</dt>
        <dd className="font-mono text-sm break-all">{value}</dd>
      </div>
    ))}
  </dl>
)

export const OfferSummary = ({ offer, assetCode, fees }: OfferSummaryProps) => {
  const { minFiat, maxFiat, totalFiat, example } = summarizeOffer(offer, fees)
  const isSale = offer.direction === "SELL"
  const fiat = (amount: typeof minFiat) =>
    amountText(amount, offer.fiatCurrency)
  const asset = (amount: typeof minFiat) => amountText(amount, assetCode)

  return (
    <Card className="gap-6">
      <CardHeader>
        <CardLabel>Summary</CardLabel>
        <h2 className="headline text-lg">
          You {isSale ? "sell" : "buy"} {assetCode}
        </h2>
      </CardHeader>
      <Figures
        rows={[
          { label: "Smallest order", value: fiat(minFiat) },
          { label: "Biggest order", value: fiat(maxFiat) },
          {
            label: isSale
              ? "You receive, if all sells"
              : "You pay, if all fills",
            value: fiat(totalFiat),
          },
        ]}
      />
      <div className="flex flex-col gap-4 border-t pt-6">
        <h3 className="label-mono text-muted-foreground">
          Example: the biggest order
        </h3>
        <Figures
          rows={[
            {
              label: isSale ? "You deposit" : "The seller deposits",
              value: asset(example?.amount ?? null),
            },
            {
              label: `Trustless Work fee, ${fees.protocolFeePercent} %`,
              value: asset(example?.protocolFee ?? null),
            },
            {
              label: `Platform fee, ${fees.platformFeePercent} %`,
              value: asset(example?.platformFee ?? null),
            },
            {
              label: isSale ? "The buyer receives" : "You receive",
              value: asset(example?.net ?? null),
            },
          ]}
        />
        <p className="text-sm text-muted-foreground">
          An estimate. Each order fixes its own fees, also when the {assetCode}{" "}
          returns to the seller.
        </p>
      </div>
    </Card>
  )
}
