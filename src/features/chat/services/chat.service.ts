import { http } from "@/lib/http"

import {
  type ChatItem,
  chatItemSchema,
  type ChatPage,
  chatPageSchema,
} from "../schemas/chat-response.schema"

const messagesPath = (orderId: string) =>
  `/api/orders/${encodeURIComponent(orderId)}/messages`

/** No cursor: the latest page. `before`: the page older than that message. `after`: the new ones. */
export type PageCursor =
  { readonly before: string } | { readonly after: string } | null

export async function readMessages(
  orderId: string,
  cursor: PageCursor,
  signal?: AbortSignal
): Promise<ChatPage> {
  const query = cursor ? `?${new URLSearchParams(cursor)}` : ""
  return chatPageSchema.parse(
    await http.get(`${messagesPath(orderId)}${query}`, { signal })
  )
}

export async function sendMessage(
  orderId: string,
  body: string
): Promise<ChatItem> {
  return chatItemSchema.parse(await http.post(messagesPath(orderId), { body }))
}
