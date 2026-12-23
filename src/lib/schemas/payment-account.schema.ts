import { z } from "zod"

import {
  checkPaymentDetails,
  type FiatCurrency,
  findPaymentMethod,
  isFiatCurrency,
  type PaymentDetails,
  type PaymentMethod,
} from "@/domain/payment-method"
import { findTextProblem, toPlainText } from "@/domain/plain-text"

const LABEL_LIMITS = { min: 1, max: 40 }
const MAX_FIELD_LENGTH = 300

const label = z.string().max(MAX_FIELD_LENGTH)
const details = z.record(z.string(), z.string().max(MAX_FIELD_LENGTH))

/** Label and details together, so that a form shows every problem at once. */
function checkContent(
  method: PaymentMethod,
  input: { label: string; details: Record<string, string> },
  context: z.RefinementCtx
): { label: string; details: PaymentDetails } | null {
  const label = toPlainText(input.label)
  const labelProblem = findTextProblem(label, LABEL_LIMITS)
  if (labelProblem) {
    context.addIssue({ code: "custom", path: ["label"], message: labelProblem })
  }

  const checked = checkPaymentDetails(method, input.details)
  if ("problems" in checked) {
    for (const { field, message } of checked.problems) {
      const path = field === null ? ["details"] : ["details", field]
      context.addIssue({ code: "custom", path, message })
    }
    return null
  }

  return labelProblem ? null : { label, details: checked.details }
}

export const paymentAccountSchema = z
  .object({
    methodCode: z.string(),
    fiatCurrency: z.string(),
    label,
    details,
  })
  .transform((input, context) => {
    const { methodCode, fiatCurrency } = input
    const method = findPaymentMethod(methodCode)

    if (!isFiatCurrency(fiatCurrency)) {
      context.addIssue({
        code: "custom",
        path: ["fiatCurrency"],
        message: "Choose a currency",
      })
      return z.NEVER
    }
    if (!method?.currencies.includes(fiatCurrency)) {
      context.addIssue({
        code: "custom",
        path: ["methodCode"],
        message: "Choose a method of this currency",
      })
      return z.NEVER
    }

    const content = checkContent(method, input, context)
    return content ? { methodCode, fiatCurrency, ...content } : z.NEVER
  })

/** The method and the currency of an account never change. */
export function paymentAccountChangesSchema(method: PaymentMethod) {
  return z
    .object({ label, details })
    .transform(
      (input, context) => checkContent(method, input, context) ?? z.NEVER
    )
}

export type PaymentAccountInput = z.input<typeof paymentAccountSchema>
export type NewPaymentAccount = {
  methodCode: string
  fiatCurrency: FiatCurrency
  label: string
  details: PaymentDetails
}
export type PaymentAccountChanges = Pick<NewPaymentAccount, "label" | "details">
