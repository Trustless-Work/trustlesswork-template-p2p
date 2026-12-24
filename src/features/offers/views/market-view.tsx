"use client"

import { useState } from "react"
import { Store01Icon } from "@hugeicons/core-free-icons"
import Link from "next/link"

import { LoadError } from "@/components/shared/load-error"
import { LoadMore } from "@/components/shared/load-more"
import { NoData } from "@/components/shared/no-data"
import { buttonVariants } from "@/components/ui/button"
import { ChoiceGroup, ChoiceOption } from "@/components/ui/choice-option"

import { type MarketTab, useMarketFilters } from "../hooks/use-market-filters"
import { useMarketOffers } from "../hooks/use-offers"
import type { Offer } from "../schemas/offer-response.schema"
import { MarketFilters } from "../ui/market-filters"
import { MarketList } from "../ui/market-list"
import { MarketListSkeleton } from "../ui/market-list-skeleton"

type RenderAccept = (offer: Offer, onClose: () => void) => React.ReactNode

const TABS = [
  { value: "buy", label: "Buy", text: "People who sell" },
  { value: "sell", label: "Sell", text: "People who buy" },
] as const

interface MarketViewProps {
  assetCode: string
  /** What opens to accept an offer. Undefined when this person cannot trade. */
  renderAccept?: RenderAccept
}

export const MarketView = ({ assetCode, renderAccept }: MarketViewProps) => {
  const market = useMarketFilters()
  // Out of the list: it stays open if the offer leaves the market meanwhile.
  const [accepting, setAccepting] = useState<Offer | null>(null)
  const { tab, direction, filters, hasFilters } = market
  const { data, isError, isFetching, refetch, ...pages } = useMarketOffers(
    direction,
    filters
  )
  const offers = data?.pages.flatMap((page) => page.offers)
  const people = TABS.find(({ value }) => value === tab)?.text

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="headline text-2xl">Market</h1>
        <Link
          href="/offers/new"
          className={buttonVariants({
            variant: "outline",
            size: "lg",
            className: "-my-1",
          })}
        >
          Publish offer
        </Link>
      </div>
      <ChoiceGroup<MarketTab>
        variant="segment"
        aria-label="What you want to do"
        className="sm:max-w-sm"
        value={tab}
        onValueChange={market.chooseTab}
      >
        {TABS.map(({ value, label }) => (
          <ChoiceOption key={value} value={value} variant="segment">
            {label}
          </ChoiceOption>
        ))}
      </ChoiceGroup>
      <MarketFilters assetCode={assetCode} market={market} />
      <p className="text-sm text-muted-foreground">
        {people} {assetCode}, newest first.
      </p>
      {offers ? (
        offers.length > 0 ? (
          <MarketList offers={offers} onAccept={renderAccept && setAccepting} />
        ) : (
          <NoData
            icon={Store01Icon}
            title={
              hasFilters ? "No offers with these filters" : "No offers yet"
            }
            description={
              hasFilters
                ? "Change or clear the filters to see more."
                : "Publish yours, and others will find it here."
            }
          />
        )
      ) : isError ? (
        <LoadError
          what="the offers"
          isRetrying={isFetching}
          onRetry={refetch}
        />
      ) : (
        <MarketListSkeleton />
      )}
      {offers && <LoadMore what="offers" {...pages} />}
      {accepting &&
        renderAccept?.(accepting, () => {
          setAccepting(null)
          void refetch()
        })}
    </div>
  )
}
