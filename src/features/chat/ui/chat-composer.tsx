"use client"

import { useId, useState } from "react"

import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Notice } from "@/components/ui/notice"
import { Textarea } from "@/components/ui/textarea"
import { CHAT_MAX_LENGTH, CHAT_TEXT_LIMITS } from "@/domain/chat"
import { findTextProblem, toPlainText } from "@/domain/plain-text"
import { cn } from "@/lib/utils"

import { describeSendError } from "../utils/chat-text"

interface ChatComposerProps {
  /** Resolves true once the server stored the message. */
  onSend: (body: string) => Promise<boolean>
  isSending: boolean
  error: unknown
  onEdit: () => void
}

/**
 * One text message. Enter sends, Shift+Enter is a new line (the server keeps one line). The text
 * stays in the field until the server answers 201: a failed send never loses it.
 */
export const ChatComposer = ({
  onSend,
  isSending,
  error,
  onEdit,
}: ChatComposerProps) => {
  const id = useId()
  const [text, setText] = useState("")
  const plain = toPlainText(text)
  const problem = findTextProblem(plain, CHAT_TEXT_LIMITS)
  const canSend = !isSending && problem === null
  const failure = error ? describeSendError(error) : null

  const send = async () => {
    if (!canSend) return
    const sent = text
    if (await onSend(plain)) {
      // Only what was sent is cleared: anything typed meanwhile stays.
      setText((current) => (current === sent ? "" : current))
    }
  }

  return (
    <form
      className="flex flex-col gap-3 border-t pt-4"
      onSubmit={(event) => {
        event.preventDefault()
        void send()
      }}
    >
      <Label htmlFor={`${id}-text`}>Message</Label>
      <Textarea
        id={`${id}-text`}
        value={text}
        placeholder="e.g. I sent the transfer at 14:05 from my savings account"
        autoComplete="off"
        aria-invalid={text !== "" && problem ? true : undefined}
        aria-describedby={`${id}-count`}
        onChange={(event) => {
          setText(event.target.value)
          if (error) onEdit()
        }}
        onKeyDown={(event) => {
          if (
            event.key === "Enter" &&
            !event.shiftKey &&
            !event.nativeEvent.isComposing
          ) {
            event.preventDefault()
            void send()
          }
        }}
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p
          id={`${id}-count`}
          className={cn(
            "font-mono text-xs text-muted-foreground",
            text !== "" && problem && "text-destructive"
          )}
        >
          {[...plain].length} / {CHAT_MAX_LENGTH}
          {text !== "" && problem && ` · ${problem}`}
        </p>
        <Button type="submit" variant="secondary" disabled={!canSend}>
          {isSending ? "Sending…" : "Send"}
        </Button>
      </div>
      {failure && (
        <Notice variant="error" title={failure.title}>
          {failure.description}
        </Notice>
      )}
    </form>
  )
}
