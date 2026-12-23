import { Card } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"

const ROWS = [
  { width: "w-40", hasButton: true },
  { width: "w-32", hasButton: false },
  { width: "w-36", hasButton: false },
  { width: "w-28", hasButton: true },
]

/** Same card and rows as `OnboardingSteps` for a new wallet. */
export const OnboardingSkeleton = () => (
  <Card role="status" aria-label="Reading your wallet from the network">
    <div className="flex flex-col divide-y">
      {ROWS.map(({ width, hasButton }) => (
        <div key={width} className="flex gap-4 py-5 first:pt-0 last:pb-0">
          <Skeleton className="mt-0.5 size-5 shrink-0 rounded-full" />
          <div className="flex flex-1 flex-col gap-3">
            <div className="flex flex-col gap-1">
              <Skeleton className={`h-6 ${width}`} />
              <Skeleton className="h-5 w-full" />
            </div>
            {hasButton && <Skeleton className="h-9 w-32 rounded-full" />}
          </div>
        </div>
      ))}
    </div>
  </Card>
)
