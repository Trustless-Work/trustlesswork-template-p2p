import { z } from "zod"

import { ORDER_ROLES } from "@/domain/order"

export const chatItemSchema = z.object({
  id: z.string(),
  author: z.object({
    role: z.enum(ORDER_ROLES),
    displayName: z.string().nullable(),
    shortAddress: z.string(),
  }),
  body: z.string(),
  createdAt: z.string(),
})

export const chatPageSchema = z.object({
  messages: z.array(chatItemSchema),
  hasOlder: z.boolean(),
  canWrite: z.boolean(),
  nextPollSeconds: z.number().int().positive(),
})

export type ChatItem = z.infer<typeof chatItemSchema>
export type ChatPage = z.infer<typeof chatPageSchema>
