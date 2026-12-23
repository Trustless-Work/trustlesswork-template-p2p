import { z } from "zod"

const CODE_LENGTH = 9

export const emailSchema = z.object({
  email: z.email("Enter a valid email address"),
})

/** People paste the code with spaces or hyphens. */
export const codeSchema = z.object({
  code: z
    .string()
    .transform((value) => value.replace(/[\s-]/g, ""))
    .refine((value) => value.length === CODE_LENGTH, {
      message: `The code has ${CODE_LENGTH} characters`,
    }),
})

export type EmailValues = z.infer<typeof emailSchema>
export type CodeValues = z.infer<typeof codeSchema>
