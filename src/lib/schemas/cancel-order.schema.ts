import { z } from "zod"

/** A bound for the parser; the only version accepted is checked by `isDeclared`. */
const MAX_VERSION_LENGTH = 16

/**
 * `POST /api/orders/[id]/cancel` (contract §1). Strict: nothing else is read, so a declaration
 * cannot arrive hidden under another name. The buyer sends `declaration`; the seller `{}`.
 */
export const cancelOrderSchema = z.strictObject({
  declaration: z
    .strictObject({
      accepted: z.boolean(),
      textVersion: z.string().max(MAX_VERSION_LENGTH),
    })
    .optional(),
})

export type CancelOrderRequest = z.output<typeof cancelOrderSchema>
