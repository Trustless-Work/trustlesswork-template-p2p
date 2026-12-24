"use client"

import { SafeIcon } from "@hugeicons/core-free-icons"

import { NoData } from "@/components/shared/no-data"
import { Button } from "@/components/ui/button"
import { Notice } from "@/components/ui/notice"
import { HttpError } from "@/lib/http"

import { useEscrowPanel } from "../hooks/use-escrow-panel"
import { EscrowPanel } from "../ui/escrow-panel"
import { EscrowPanelSkeleton } from "../ui/escrow-panel-skeleton"

/** Our own words when the server explains why Trustless Work could not be read. */
function reasonOf(error: Error): string {
  return error instanceof HttpError && error.code === "ESCROW_UNAVAILABLE"
    ? error.message
    : "Check your connection."
}

/** The escrow of an order. A failure stays here: the rest of the order page works. */
export const EscrowPanelView = ({ orderId }: { orderId: string }) => {
  const { data, error, isFetching, refetch } = useEscrowPanel(orderId)

  const failure = error && (
    <Notice
      variant="error"
      title="We could not read the escrow"
      action={
        <Button
          variant="outline"
          size="sm"
          onClick={() => refetch()}
          disabled={isFetching}
        >
          {isFetching ? "Trying…" : "Try again"}
        </Button>
      }
    >
      {reasonOf(error)}
    </Notice>
  )

  if (!data) return failure || <EscrowPanelSkeleton />
  return (
    <div className="flex flex-col gap-4">
      {failure}
      {data.exists ? (
        <EscrowPanel escrow={data} />
      ) : (
        <NoData
          icon={SafeIcon}
          title="No escrow yet"
          description="It appears here once the seller deposits."
        />
      )}
    </div>
  )
}
