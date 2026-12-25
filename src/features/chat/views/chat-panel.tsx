"use client"

import { Message01Icon } from "@hugeicons/core-free-icons"

import { LoadError } from "@/components/shared/load-error"
import { NoData } from "@/components/shared/no-data"
import { Notice } from "@/components/ui/notice"
import { Skeleton } from "@/components/ui/skeleton"

import { useChat } from "../hooks/use-chat"
import { ChatComposer } from "../ui/chat-composer"
import { ChatMessages } from "../ui/chat-messages"
import { announcementOf } from "../utils/chat-text"

/** Mirrors the list and the field (SKELETONS.mdc). */
const ChatSkeleton = () => (
  <div className="flex flex-col gap-3" aria-hidden>
    <div className="flex flex-col divide-y">
      {Array.from({ length: 3 }).map((_, index) => (
        <div key={index} className="flex flex-col gap-1 py-3">
          <div className="flex items-center gap-2">
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-3 w-12" />
            <Skeleton className="h-3 w-28" />
          </div>
          <Skeleton className="h-4 w-64 max-w-full" />
        </div>
      ))}
    </div>
    <div className="flex flex-col gap-3 border-t pt-4">
      <Skeleton className="h-3 w-16" />
      <Skeleton className="h-24 w-full rounded-control" />
      <div className="flex items-center justify-between gap-3">
        <Skeleton className="h-3 w-16" />
        <Skeleton className="h-9 w-20 rounded-full" />
      </div>
    </div>
  </div>
)

/**
 * The chat of the order room (#72): the buyer and the seller write; the arbiter of a dispute reads.
 * It goes in the order room's chat slot, inside the room's query client.
 */
export const ChatPanel = ({ orderId }: { orderId: string }) => {
  const {
    chat,
    viewer,
    messages,
    hasOlder,
    olderStatus,
    loadOlder,
    canWrite,
    sentHere,
    send,
  } = useChat(orderId)
  const { data, error, isFetching, refetch, dataUpdatedAt } = chat

  if (!data) {
    return error ? (
      <LoadError what="the chat" isRetrying={isFetching} onRetry={refetch} />
    ) : (
      <ChatSkeleton />
    )
  }

  const announcement = announcementOf(data.arrived, viewer, sentHere)

  return (
    <div className="flex flex-col gap-4">
      {error && (
        <LoadError
          what="the latest messages"
          isRetrying={isFetching}
          onRetry={refetch}
        />
      )}
      {messages.length > 0 ? (
        <ChatMessages
          messages={messages}
          viewer={viewer}
          hasOlder={hasOlder}
          olderStatus={olderStatus}
          onLoadOlder={() => void loadOlder()}
        />
      ) : (
        <NoData
          icon={Message01Icon}
          title="No messages yet"
          description="Messages between the buyer and the seller of this order show here."
        />
      )}
      {/* FR-026: a new node per read, so the same words are said again for a new message. */}
      <div aria-live="polite" className="sr-only">
        {announcement && <p key={dataUpdatedAt}>{announcement}</p>}
      </div>
      {canWrite ? (
        <ChatComposer
          isSending={send.isPending}
          error={send.error}
          onEdit={send.reset}
          onSend={(body) =>
            send.mutateAsync(body).then(
              () => true,
              () => false
            )
          }
        />
      ) : (
        <Notice
          title={
            viewer === "arbiter"
              ? "You read this chat as the arbiter"
              : "This chat is read-only"
          }
        >
          {viewer === "arbiter"
            ? "Only the buyer and the seller write in it."
            : "The order is closed. Its messages stay here."}
        </Notice>
      )}
    </div>
  )
}
