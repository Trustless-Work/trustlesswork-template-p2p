import type { OfferConditions, OfferDirection } from "@/domain/offer"
import { withQuery } from "@/helpers/query.helper"
import { http } from "@/lib/http"
import type { MarketFilters } from "@/lib/schemas/market-filters.schema"

import {
  type MarketPage,
  marketPageSchema,
  type OwnOffersPage,
  ownOffersPageSchema,
} from "../schemas/offer-response.schema"

const OFFERS_PATH = "/api/offers"

export async function listMarketOffers(
  direction: OfferDirection,
  { currency, method, amount }: MarketFilters,
  cursor: string | null,
  signal?: AbortSignal
): Promise<MarketPage> {
  const path = withQuery(OFFERS_PATH, {
    direction,
    currency,
    method,
    amount,
    cursor,
  })
  return marketPageSchema.parse(await http.get(path, { signal }))
}

export async function listOwnOffers(
  cursor: string | null,
  signal?: AbortSignal
): Promise<OwnOffersPage> {
  const path = withQuery(`${OFFERS_PATH}/mine`, { cursor })
  return ownOffersPageSchema.parse(await http.get(path, { signal }))
}

export async function publishOffer(offer: OfferConditions): Promise<void> {
  await http.post(OFFERS_PATH, offer)
}

export async function withdrawOffer(id: string): Promise<void> {
  await http.post(`${OFFERS_PATH}/${id}/withdraw`)
}
