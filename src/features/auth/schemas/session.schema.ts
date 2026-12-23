import { z } from "zod"

export const challengeResponseSchema = z.object({
  challengeId: z.string(),
  message: z.string(),
})

export const sessionUserSchema = z.object({
  id: z.string(),
  walletAddress: z.string(),
  isArbiter: z.boolean(),
})

export type SessionUser = z.infer<typeof sessionUserSchema>
