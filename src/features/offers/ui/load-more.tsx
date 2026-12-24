"use client"

import { Button } from "@/components/ui/button"
import { Notice } from "@/components/ui/notice"

interface LoadMoreProps {
  hasNextPage: boolean
  isFetchingNextPage: boolean
  isFetchNextPageError: boolean
  fetchNextPage: () => unknown
}

export const LoadMore = ({
  hasNextPage,
  isFetchingNextPage,
  isFetchNextPageError,
  fetchNextPage,
}: LoadMoreProps) => {
  if (!hasNextPage) return null

  return (
    <div className="flex flex-col items-center gap-3">
      {isFetchNextPageError && (
        <Notice variant="error" title="We could not load more offers">
          Check your connection and try again.
        </Notice>
      )}
      <Button
        variant="outline"
        onClick={() => fetchNextPage()}
        disabled={isFetchingNextPage}
      >
        {isFetchingNextPage ? "Loading…" : "Load more"}
      </Button>
    </div>
  )
}
