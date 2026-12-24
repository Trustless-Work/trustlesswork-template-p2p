import { z } from "zod"

import { OFFER_DIRECTIONS } from "@/domain/offer"
import { isDecimalAmount } from "@/types"

const amount = z.string().refine(isDecimalAmount)

const offerSchema = z.object({
  id: z.string(),
  direction: z.enum(OFFER_DIRECTIONS),
  situation: z.enum(["ACTIVE", "SOLD_OUT", "WITHDRAWN"]),
  assetCode: z.string(),
  fiatCurrency: z.string(),
  price: amount,
  minAmount: amount,
  maxAmount: amount,
  totalAmount: amount,
  availableAmount: amount,
  paymentWindowMinutes: z.number(),
  methodCodes: z.array(z.string()),
  createdAt: z.string(),
  author: z.object({
    displayName: z.string().nullable(),
    shortAddress: z.string(),
  }),
  isOwn: z.boolean(),
})

const ownOfferSchema = offerSchema.extend({ orderCount: z.number() })

const nextCursor = z.string().nullable()

export const marketPageSchema = z.object({
  offers: z.array(offerSchema),
  nextCursor,
})
export const ownOffersPageSchema = z.object({
  offers: z.array(ownOfferSchema),
  nextCursor,
})

export type Offer = z.infer<typeof offerSchema>
export type OwnOffer = z.infer<typeof ownOfferSchema>
export type MarketPage = z.infer<typeof marketPageSchema>
export type OwnOffersPage = z.infer<typeof ownOffersPageSchema>
