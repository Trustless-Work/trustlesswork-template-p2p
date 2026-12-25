import { CHAT_RATE, type ChatReader } from "@/domain/chat"
import type { ErrorText } from "@/helpers/request-error.helper"
import { HttpError } from "@/lib/http"

import type { ChatItem } from "../schemas/chat-response.schema"

export const ROLE_LABELS = { buyer: "Buyer", seller: "Seller" } as const

export const authorName = ({ author }: ChatItem): string =>
  author.displayName ?? author.shortAddress

/**
 * FR-026: what a screen reader says when messages of the other party arrive by polling. Nothing for
 * the person's own messages, whichever tab sent them. The arbiter hears both parties.
 */
export function announcementOf(
  arrived: readonly ChatItem[],
  viewer: ChatReader | undefined,
  sentHere: ReadonlySet<string>
): string {
  const others = arrived.filter(
    (item) => item.author.role !== viewer && !sentHere.has(item.id)
  )
  const last = others.at(-1)
  if (!last) return ""
  const from = `${authorName(last)}, ${ROLE_LABELS[last.author.role].toLowerCase()}`
  return others.length === 1
    ? `New message from ${from}`
    : `${others.length} new messages, the last from ${from}`
}

const BY_CODE: Readonly<Record<string, ErrorText>> = {
  UNAUTHENTICATED: {
    title: "Your session ended",
    description: "Sign in again. Your message was not sent and is still here.",
  },
  ORDER_NOT_FOUND: {
    title: "This chat is not available",
    description: "Only the buyer and the seller of the order can write here.",
  },
  ACTOR_NOT_ALLOWED: {
    title: "You cannot write here",
    description: "Only the buyer and the seller write in the chat.",
  },
  ORDER_STATE_NOT_ALLOWED: {
    title: "This order is closed",
    description: "Its chat is read-only now. Your message was not sent.",
  },
  VALIDATION_FAILED: {
    title: "The server did not accept this message",
    description:
      "Write plain text of 1 to 1000 characters, without invisible characters.",
  },
  FILE_TOO_LARGE: {
    title: "The message is too long",
    description: "Write at most 1000 characters.",
  },
}

const MAYBE_SENT: ErrorText = {
  title: "We could not confirm it was sent",
  description:
    "The connection was lost before the server answered. Check the chat before you send it again.",
}

/** Whether the server may have stored it anyway: a lost connection or an unexpected server error. */
export function isUnknownResult(error: unknown): boolean {
  return (
    !(error instanceof HttpError) ||
    error.kind === "network" ||
    error.kind === "invalid_response" ||
    error.kind === "server"
  )
}

/** Plain words for every code of contract §4; the message typed is never lost by a failure. */
export function describeSendError(error: unknown): ErrorText {
  if (isUnknownResult(error)) return MAYBE_SENT
  const { code, retryAfterSeconds } = error as HttpError
  if (code === "CHAT_RATE_LIMITED") {
    const wait = retryAfterSeconds ? `in ${retryAfterSeconds} s` : "in a minute"
    return {
      title: "Wait before you send more",
      description: `You can send ${CHAT_RATE.messages} messages a minute. Try again ${wait}; your message is still here.`,
    }
  }
  return (
    BY_CODE[code ?? ""] ?? {
      title: "The server did not accept it",
      description: "Your message was not sent and is still here. Try again.",
    }
  )
}
