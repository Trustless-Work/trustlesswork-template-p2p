"use client"

import type { FeePercents } from "@/domain/money"
import { MarketView } from "@/features/offers/views/market-view"
import { AcceptOfferView } from "@/features/orders/views/accept-offer-view"

interface MarketScreenProps {
  assetCode: string
  fees: FeePercents
  canTrade: boolean
}

/** Joins two features: the offers, and accepting one of them. */
export const MarketScreen = ({
  assetCode,
  fees,
  canTrade,
}: MarketScreenProps) => (
  <MarketView
    assetCode={assetCode}
    renderAccept={
      canTrade
        ? (offer, onClose) => (
            <AcceptOfferView offer={offer} fees={fees} onClose={onClose} />
          )
        : undefined
    }
  />
)
