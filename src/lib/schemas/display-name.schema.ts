import { z } from "zod"

import { findTextProblem, toPlainText } from "@/domain/plain-text"

/** An empty name removes it: the short address is shown instead. */
export const displayNameSchema = z.object({
  displayName: z
    .string()
    .nullable()
    .transform((name) => toPlainText(name ?? "") || null)
    .superRefine((name, context) => {
      const problem = name && findTextProblem(name, { min: 2, max: 40 })
      if (problem) context.addIssue({ code: "custom", message: problem })
    }),
})

export type DisplayNameInput = z.input<typeof displayNameSchema>
export type DisplayNameChange = z.output<typeof displayNameSchema>
