"use client"

import { useState } from "react"
import { Tag01Icon } from "@hugeicons/core-free-icons"
import Link from "next/link"

import { LoadError } from "@/components/shared/load-error"
import { LoadMore } from "@/components/shared/load-more"
import { NoData } from "@/components/shared/no-data"
import { buttonVariants } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"

import { useOwnOffers } from "../hooks/use-offers"
import { OwnOfferRow } from "../ui/own-offer-row"

const LIST_CLASS = "flex flex-col divide-y"

const OwnOffersSkeleton = () => (
  <Card>
    <div role="status" className={LIST_CLASS}>
      <span className="sr-only">Loading your offers</span>
      {[1, 2, 3].map((row) => (
        <div
          key={row}
          className="flex flex-col gap-4 py-6 last:pb-0 first-of-type:pt-0"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex flex-col gap-1">
              <div className="flex items-center gap-3">
                <Skeleton className="h-6 w-36" />
                <Skeleton className="h-5 w-18 rounded-full" />
              </div>
              <Skeleton className="h-5 w-48" />
            </div>
            <Skeleton className="h-8 w-22 rounded-full" />
          </div>
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            {[1, 2, 3, 4].map((figure) => (
              <div key={figure} className="flex flex-col gap-1">
                <Skeleton className="h-4 w-16" />
                <Skeleton className="h-5 w-28" />
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  </Card>
)

export const OwnOffersView = () => {
  const { data, isError, isFetching, refetch, ...pages } = useOwnOffers()
  const [askingId, setAskingId] = useState<string | null>(null)
  const offers = data?.pages.flatMap((page) => page.offers)

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="headline text-2xl">My offers</h1>
        <Link
          href="/offers/new"
          className={buttonVariants({ size: "lg", className: "-my-1" })}
        >
          Publish offer
        </Link>
      </div>
      {offers ? (
        offers.length > 0 ? (
          <Card>
            <ul className={LIST_CLASS}>
              {offers.map((offer) => (
                <OwnOfferRow
                  key={offer.id}
                  offer={offer}
                  isAsking={askingId === offer.id}
                  isDisabled={askingId !== null}
                  onAskingChange={(isAsking) =>
                    setAskingId(isAsking ? offer.id : null)
                  }
                />
              ))}
            </ul>
          </Card>
        ) : (
          <NoData
            icon={Tag01Icon}
            title="You have no offers"
            description="Publish one to buy or sell. It does not move your funds."
          />
        )
      ) : isError ? (
        <LoadError
          what="the offers"
          isRetrying={isFetching}
          onRetry={refetch}
        />
      ) : (
        <OwnOffersSkeleton />
      )}
      {offers && <LoadMore what="offers" {...pages} />}
    </div>
  )
}
