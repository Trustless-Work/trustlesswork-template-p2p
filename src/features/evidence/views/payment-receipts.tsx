"use client"

import { Invoice03Icon } from "@hugeicons/core-free-icons"

import { LoadError } from "@/components/shared/load-error"
import { NoData } from "@/components/shared/no-data"
import { Skeleton } from "@/components/ui/skeleton"

import { useEvidence } from "../hooks/use-evidence"
import { EvidenceList } from "../ui/evidence-list"
import { EvidenceUploader } from "../ui/evidence-uploader"

/** Mirrors one receipt of the list (SKELETONS.mdc). */
const ReceiptsSkeleton = () => (
  <div className="flex flex-col gap-2" aria-hidden>
    <Skeleton className="h-4 w-48" />
    <Skeleton className="h-4 w-72 max-w-full" />
    <Skeleton className="h-3 w-56" />
  </div>
)

/**
 * The buyer's payment receipts (F-05): the list for both parties, and the uploader only when the
 * server says this person may add one now (the buyer in custody). Adding one moves nothing: it is a
 * signal, never a proof (BR-05). It goes in the payment area of the order room.
 */
export const PaymentReceipts = ({ orderId }: { orderId: string }) => {
  const { data, error, isFetching, refetch } = useEvidence(orderId)

  if (!data) {
    return error ? (
      <LoadError
        what="the receipts"
        isRetrying={isFetching}
        onRetry={refetch}
      />
    ) : (
      <ReceiptsSkeleton />
    )
  }

  const receipts = data.items.filter(
    ({ context }) => context === "PAYMENT_RECEIPT"
  )
  const add = data.canAdd.find(({ context }) => context === "PAYMENT_RECEIPT")

  return (
    <div className="flex flex-col gap-4">
      {error && (
        <LoadError
          what="the latest receipts"
          isRetrying={isFetching}
          onRetry={refetch}
        />
      )}
      {receipts.length > 0 ? (
        <EvidenceList orderId={orderId} items={receipts} />
      ) : (
        !add && (
          <NoData
            icon={Invoice03Icon}
            title="No receipt"
            description="The buyer attached no receipt to this order."
          />
        )
      )}
      {add && (
        <EvidenceUploader
          orderId={orderId}
          context="PAYMENT_RECEIPT"
          kinds={add.kinds}
          filesLeft={add.filesLeft}
          textsLeft={add.textsLeft}
          isOptional
        />
      )}
    </div>
  )
}
