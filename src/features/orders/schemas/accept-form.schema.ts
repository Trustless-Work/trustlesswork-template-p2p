import { z } from "zod"

import type { FeePercents } from "@/domain/money"

import {
  type AmountUnit,
  type OfferToAccept,
  type OrderPlan,
  planOrder,
} from "../utils/plan-order"

const AMOUNT_UNITS = ["asset", "fiat"] as const satisfies readonly AmountUnit[]

export function acceptFormSchema(offer: OfferToAccept, fees: FeePercents) {
  return z
    .object({
      unit: z.enum(AMOUNT_UNITS),
      amount: z.string(),
      methodCode: z.string(),
      /** Only a seller chooses one. */
      accountId: z.string().nullable(),
    })
    .transform(({ unit, amount, ...payment }, context) => {
      const result = planOrder(offer, { unit, text: amount }, fees)
      if ("problem" in result) {
        context.addIssue({
          code: "custom",
          path: ["amount"],
          message: result.problem,
        })
      }
      if (offer.direction === "SELL" && payment.methodCode === "") {
        context.addIssue({
          code: "custom",
          path: ["methodCode"],
          message: "Choose how you pay",
        })
      }
      if (offer.direction === "BUY" && payment.accountId === null) {
        context.addIssue({
          code: "custom",
          path: ["accountId"],
          message: "Choose where you are paid",
        })
      }
      return "plan" in result
        ? { ...payment, plan: result.plan satisfies OrderPlan }
        : z.NEVER
    })
}

type AcceptFormSchema = ReturnType<typeof acceptFormSchema>
export type AcceptFormValues = z.input<AcceptFormSchema>
export type AcceptedForm = z.output<AcceptFormSchema>
