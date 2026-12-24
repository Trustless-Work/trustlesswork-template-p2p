import { z } from "zod"

import {
  checkOffer,
  OFFER_DIRECTIONS,
  type OfferConditions,
} from "@/domain/offer"
import { isEntityId } from "@/types"

const MAX_TEXT_LENGTH = 40
const MAX_METHODS = 20

const text = z.string().max(MAX_TEXT_LENGTH)

/** A new offer. The form and the endpoint use it, so they apply the same rules. */
export const offerSchema = z
  .object({
    direction: z.enum(OFFER_DIRECTIONS),
    fiatCurrency: text,
    price: text,
    minAmount: text,
    maxAmount: text,
    totalAmount: text,
    paymentWindowMinutes: z.number(),
    paymentMethods: z
      .array(
        z.object({
          methodCode: text,
          paymentAccountId: z.string().refine(isEntityId).nullable(),
        })
      )
      .max(MAX_METHODS),
  })
  .transform((input, context): OfferConditions => {
    const result = checkOffer(input)
    if ("conditions" in result) return result.conditions

    for (const { field, message } of result.problems) {
      context.addIssue({ code: "custom", path: [field], message })
    }
    return z.NEVER
  })

export type OfferFormValues = z.input<typeof offerSchema>
