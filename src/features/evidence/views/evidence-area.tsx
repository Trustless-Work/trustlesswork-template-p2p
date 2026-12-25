"use client"

import { FileAttachmentIcon } from "@hugeicons/core-free-icons"

import { LoadError } from "@/components/shared/load-error"
import { NoData } from "@/components/shared/no-data"
import { Skeleton } from "@/components/ui/skeleton"

import { useEvidence } from "../hooks/use-evidence"
import { EvidenceList } from "../ui/evidence-list"
import { EvidenceUploader } from "../ui/evidence-uploader"

/** Mirrors one record of the list (SKELETONS.mdc). */
const EvidenceSkeleton = () => (
  <div className="flex flex-col gap-2" aria-hidden>
    <Skeleton className="h-4 w-48" />
    <Skeleton className="h-4 w-72 max-w-full" />
    <Skeleton className="h-3 w-56" />
  </div>
)

/**
 * The Evidence area of the order page (FR-028): the list for the parties and the arbiter, and the
 * uploader only when the server says this person may add dispute evidence now. The receipt uploader
 * belongs to *I have paid* (F-05).
 */
export const EvidenceArea = ({ orderId }: { orderId: string }) => {
  const { data, error, isFetching, refetch } = useEvidence(orderId)

  if (!data) {
    return error ? (
      <LoadError
        what="the evidence"
        isRetrying={isFetching}
        onRetry={refetch}
      />
    ) : (
      <EvidenceSkeleton />
    )
  }

  const dispute = data.canAdd.find(({ context }) => context === "DISPUTE")

  return (
    <div className="flex flex-col gap-6">
      {error && (
        <LoadError
          what="the latest evidence"
          isRetrying={isFetching}
          onRetry={refetch}
        />
      )}
      {data.items.length > 0 ? (
        <EvidenceList orderId={orderId} items={data.items} />
      ) : (
        <NoData
          icon={FileAttachmentIcon}
          title="No evidence yet"
          description="Files, bank references and notes of this order show here."
        />
      )}
      {dispute && (
        <div className="flex flex-col gap-4 border-t pt-6">
          <h3 className="label-mono text-muted-foreground">Add evidence</h3>
          <EvidenceUploader
            orderId={orderId}
            context="DISPUTE"
            kinds={dispute.kinds}
            filesLeft={dispute.filesLeft}
            textsLeft={dispute.textsLeft}
          />
        </div>
      )}
    </div>
  )
}
