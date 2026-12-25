"use client"

import { useLayoutEffect, useRef } from "react"

import { Button } from "@/components/ui/button"
import { Notice } from "@/components/ui/notice"
import type { ChatReader } from "@/domain/chat"

import type { ChatItem } from "../schemas/chat-response.schema"
import { authorName, ROLE_LABELS } from "../utils/chat-text"

const timeFormat = new Intl.DateTimeFormat("en", {
  dateStyle: "medium",
  timeStyle: "short",
})

/** Within this many pixels of the end, the list follows new messages. */
const NEAR_END_PX = 48

interface ChatMessagesProps {
  messages: readonly ChatItem[]
  viewer: ChatReader | undefined
  hasOlder: boolean
  olderStatus: "idle" | "loading" | "failed"
  onLoadOlder: () => void
}

/**
 * §5.11: the messages, oldest first, divided by 1 px lines. The text comes from the parties: it is
 * rendered as a text node only, never as markup, and a link in it is not clickable (FR-022).
 */
export const ChatMessages = ({
  messages,
  viewer,
  hasOlder,
  olderStatus,
  onLoadOlder,
}: ChatMessagesProps) => {
  const region = useRef<HTMLDivElement>(null)
  const firstId = messages[0]?.id
  const lastId = messages.at(-1)?.id
  const seen = useRef({
    firstId: undefined as string | undefined,
    lastId: undefined as string | undefined,
    height: 0,
    top: 0,
    nearEnd: true,
  })

  const remember = () => {
    const element = region.current
    if (!element) return
    seen.current.height = element.scrollHeight
    seen.current.top = element.scrollTop
    seen.current.nearEnd =
      element.scrollHeight - element.scrollTop - element.clientHeight <=
      NEAR_END_PX
  }

  // Older messages keep what was on screen in place; new ones are followed only from the end.
  useLayoutEffect(() => {
    const element = region.current
    if (!element) return
    const before = seen.current
    const prepended = before.firstId !== undefined && before.firstId !== firstId
    if (prepended && before.lastId === lastId) {
      element.scrollTop = before.top + (element.scrollHeight - before.height)
    } else if (before.lastId !== lastId && before.nearEnd) {
      element.scrollTop = element.scrollHeight
    }
    seen.current.firstId = firstId
    seen.current.lastId = lastId
    remember()
  }, [firstId, lastId])

  // The button leaves with the last older page: the focus goes to the list, not to the page. In
  // the same commit that removes the button, so no keypress ever lands on the page in between.
  const hadOlder = useRef(hasOlder)
  useLayoutEffect(() => {
    if (
      hadOlder.current &&
      !hasOlder &&
      document.activeElement === document.body
    ) {
      region.current?.focus()
    }
    hadOlder.current = hasOlder
  }, [hasOlder])

  return (
    <div className="flex flex-col gap-3">
      {hasOlder && (
        <div className="flex flex-col items-center gap-3">
          {olderStatus === "failed" && (
            <Notice variant="error" title="We could not load earlier messages">
              Check your connection and try again.
            </Notice>
          )}
          <Button
            variant="outline"
            size="sm"
            disabled={olderStatus === "loading"}
            onClick={onLoadOlder}
          >
            {olderStatus === "loading" ? "Loading…" : "Show earlier messages"}
          </Button>
        </div>
      )}
      {/* Focusable so that it scrolls by keyboard; not a live region: the panel announces. */}
      <div
        ref={region}
        role="region"
        aria-label="Messages"
        tabIndex={0}
        onScroll={remember}
        className="max-h-96 overflow-y-auto rounded-control outline-none focus-visible:ring-3 focus-visible:ring-primary/30"
      >
        <ol className="flex flex-col divide-y">
          {messages.map((item) => {
            const isOwn = viewer !== undefined && item.author.role === viewer
            return (
              <li key={item.id} className="flex flex-col gap-1 py-3">
                <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm">
                  <span className="font-medium wrap-anywhere">
                    {isOwn ? "You" : authorName(item)}
                  </span>
                  <span className="label-mono text-muted-foreground">
                    {ROLE_LABELS[item.author.role]}
                  </span>
                  <time
                    dateTime={item.createdAt}
                    className="font-mono text-xs text-muted-foreground"
                  >
                    {timeFormat.format(new Date(item.createdAt))}
                  </time>
                </p>
                <p className="text-sm wrap-anywhere whitespace-pre-wrap">
                  {item.body}
                </p>
              </li>
            )
          })}
        </ol>
      </div>
    </div>
  )
}
