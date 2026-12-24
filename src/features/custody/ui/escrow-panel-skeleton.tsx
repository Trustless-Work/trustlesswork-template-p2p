import { Skeleton } from "@/components/ui/skeleton"

const Line = () => (
  <div className="flex justify-between gap-4">
    <Skeleton className="h-5 w-20" />
    <Skeleton className="h-5 w-28" />
  </div>
)

const SectionSkeleton = ({ children }: { children: React.ReactNode }) => (
  <div className="flex flex-col gap-3 border-t pt-4">
    <Skeleton className="h-4 w-20" />
    {children}
  </div>
)

/** Mirrors `EscrowPanel`: figures, milestone, roles, deposits and links. */
export const EscrowPanelSkeleton = () => (
  <div role="status" className="flex flex-col gap-4">
    <span className="sr-only">Loading the escrow</span>
    <div className="flex flex-col gap-3">
      {Array.from({ length: 4 }, (_, line) => (
        <Line key={line} />
      ))}
    </div>
    <SectionSkeleton>
      <Skeleton className="h-5 w-3/4" />
      <Skeleton className="h-5 w-32" />
    </SectionSkeleton>
    <SectionSkeleton>
      <div className="flex flex-col divide-y">
        {Array.from({ length: 5 }, (_, row) => (
          <div
            key={row}
            className="flex justify-between gap-4 py-3 first:pt-0 last:pb-0"
          >
            <div className="flex flex-col gap-1">
              <Skeleton className="h-5 w-24" />
              <Skeleton className="h-5 w-36" />
            </div>
            <Skeleton className="h-5 w-24" />
          </div>
        ))}
      </div>
    </SectionSkeleton>
    <SectionSkeleton>
      <div className="flex flex-col gap-1">
        <Skeleton className="h-5 w-28" />
        <Skeleton className="h-5 w-48" />
        <Skeleton className="h-7 w-32" />
      </div>
    </SectionSkeleton>
    <div className="flex flex-col gap-1 border-t pt-4">
      <Skeleton className="h-7 w-48" />
      <Skeleton className="h-7 w-40" />
    </div>
  </div>
)
