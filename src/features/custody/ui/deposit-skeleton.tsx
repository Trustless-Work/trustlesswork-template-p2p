import { Skeleton } from "@/components/ui/skeleton"

/** Mirrors the deposit: the sentence on two approvals and the three steps. */
export const DepositSkeleton = () => (
  <div role="status" className="flex flex-col gap-5">
    <span className="sr-only">Loading the deposit</span>
    <Skeleton className="h-5 w-full max-w-md" />
    <div className="flex flex-col divide-y">
      {Array.from({ length: 3 }, (_, step) => (
        <div key={step} className="flex gap-4 py-5 first:pt-0 last:pb-0">
          <Skeleton className="size-5 shrink-0 rounded-full" />
          <div className="flex flex-1 flex-col gap-2">
            <Skeleton className="h-5 w-40" />
            <Skeleton className="h-4 w-full max-w-sm" />
          </div>
        </div>
      ))}
    </div>
  </div>
)
