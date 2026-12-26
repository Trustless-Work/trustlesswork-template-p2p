"use client"

import { useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"

import { CHAT_PAGE_SIZE, CHAT_POLL_SECONDS } from "@/domain/chat"
import { isFinalState } from "@/domain/order-state-machine"
import { orderQueryKeys } from "@/lib/query-keys"

import type { ChatItem } from "../schemas/chat-response.schema"
import { readMessages, sendMessage } from "../services/chat.service"
import { viewerOf } from "../utils/viewer"

export const chatKey = (orderId: string) => ["chat", orderId] as const

/** Bounds the catch-up of one poll after a long pause: the next poll goes on from there. */
const MAX_PAGES_PER_POLL = 10

export interface ChatState {
  /** The latest page and every newer message, oldest first. */
  readonly messages: readonly ChatItem[]
  /** Messages older than the latest page exist. */
  readonly hasOlder: boolean
  readonly canWrite: boolean
  readonly pollSeconds: number
  /** What this read added: empty on the first one. */
  readonly arrived: readonly ChatItem[]
}

interface OlderPages {
  readonly messages: readonly ChatItem[]
  readonly hasOlder: boolean | null
  readonly status: "idle" | "loading" | "failed"
}

/**
 * The first read takes the latest page; every later read asks only for what is newer than the last
 * message known (`after`), page after page until it is up to date.
 */
async function readNewer(
  orderId: string,
  previous: ChatState | undefined,
  signal: AbortSignal
): Promise<ChatState> {
  const known = previous?.messages ?? []
  const newest = known.at(-1)
  if (!previous || !newest) {
    const page = await readMessages(orderId, null, signal)
    return {
      messages: page.messages,
      hasOlder: page.hasOlder,
      canWrite: page.canWrite,
      pollSeconds: page.nextPollSeconds,
      arrived: previous ? page.messages : [],
    }
  }

  const arrived: ChatItem[] = []
  let after = newest.id
  let page = await readMessages(orderId, { after }, signal)
  arrived.push(...page.messages)
  for (
    let read = 1;
    page.messages.length === CHAT_PAGE_SIZE && read < MAX_PAGES_PER_POLL;
    read++
  ) {
    after = page.messages[page.messages.length - 1].id
    page = await readMessages(orderId, { after }, signal)
    arrived.push(...page.messages)
  }
  return {
    messages: [...known, ...arrived],
    hasOlder: previous.hasOlder,
    canWrite: page.canWrite,
    pollSeconds: page.nextPollSeconds,
    arrived,
  }
}

/**
 * The order's chat (FR-025): polled while the page is visible (TanStack pauses the interval in a
 * hidden tab and reads again when it comes back), until the order is closed. Older pages are kept
 * apart, so a poll never races them.
 */
export function useChat(orderId: string) {
  const client = useQueryClient()
  const key = chatKey(orderId)
  // The order room keeps the order in this key; the chat only watches it.
  const viewer = useQuery({
    queryKey: orderQueryKeys.detail(orderId),
    // No queryFn of its own (not even `skipToken`): a refetch of the key then runs the room's.
    enabled: false,
    select: viewerOf,
  }).data
  const isClosed = viewer?.state !== undefined && isFinalState(viewer.state)

  const chat = useQuery({
    queryKey: key,
    queryFn: ({ signal }) =>
      readNewer(orderId, client.getQueryData<ChatState>(key), signal),
    // Once closed, one more read: the server's own `canWrite: false` comes with any last message.
    refetchInterval: ({ state: { data } }) =>
      isClosed && data?.canWrite === false
        ? false
        : (data?.pollSeconds ?? CHAT_POLL_SECONDS) * 1000,
    refetchIntervalInBackground: false,
  })

  const [older, setOlder] = useState<OlderPages>({
    messages: [],
    hasOlder: null,
    status: "idle",
  })
  const [sentHere, setSentHere] = useState<ReadonlySet<string>>(new Set())

  const loadOlder = async () => {
    const first = older.messages[0] ?? chat.data?.messages[0]
    if (!first || older.status === "loading") return
    setOlder((current) => ({ ...current, status: "loading" }))
    try {
      const page = await readMessages(orderId, { before: first.id })
      setOlder((current) => ({
        messages: [...page.messages, ...current.messages],
        hasOlder: page.hasOlder,
        status: "idle",
      }))
    } catch {
      setOlder((current) => ({ ...current, status: "failed" }))
    }
  }

  const send = useMutation({
    mutationFn: (body: string) => sendMessage(orderId, body),
    onSuccess: (message) => {
      setSentHere((current) => new Set(current).add(message.id))
    },
    // A closed order or a lost answer: the chat is read again either way.
    onSettled: () => client.invalidateQueries({ queryKey: key }),
  })

  const data = chat.data
  return {
    chat,
    viewer: viewer?.role,
    messages: data ? [...older.messages, ...data.messages] : [],
    hasOlder: older.hasOlder ?? data?.hasOlder ?? false,
    olderStatus: older.status,
    loadOlder,
    canWrite: (data?.canWrite ?? false) && !isClosed,
    sentHere,
    send,
  }
}
