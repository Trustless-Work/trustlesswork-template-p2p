import { z } from "zod"

import { ASSET_DECIMALS, compareAmounts, parseAmount } from "@/domain/money"
import { type DecimalAmount, isEntityId } from "@/types"

const MAX_TEXT_LENGTH = 40
const NOTHING = "0" as DecimalAmount

const text = z.string().max(MAX_TEXT_LENGTH)

/** What a person decides when they accept an offer. The rest comes from the offer. */
export const newOrderSchema = z.object({
  /** Made once per dialog: repeating the request does not create another order. */
  idempotencyKey: z.uuid(),
  assetAmount: text.transform((value, context): DecimalAmount => {
    const amount = parseAmount(value, ASSET_DECIMALS)
    if (amount && compareAmounts(amount, NOTHING) > 0) return amount
    context.addIssue({ code: "custom", message: "Enter an amount above 0" })
    return z.NEVER
  }),
  paymentMethodCode: text,
  /** Where a seller who accepts a buy offer is paid. Null for a buyer. */
  paymentAccountId: z.string().refine(isEntityId).nullable(),
  /** The one the person saw. */
  platformFeePercent: text,
})

export type NewOrder = z.output<typeof newOrderSchema>
