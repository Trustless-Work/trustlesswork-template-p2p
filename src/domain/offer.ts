/** What the author of the offer does with the asset (OD-B10). */
export const OFFER_DIRECTIONS = ["SELL", "BUY"] as const
export type OfferDirection = (typeof OFFER_DIRECTIONS)[number]
