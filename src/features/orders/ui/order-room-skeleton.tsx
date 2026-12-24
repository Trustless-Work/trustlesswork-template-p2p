import { Card } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"

const Lines = ({ count }: { count: number }) =>
  Array.from({ length: count }, (_, line) => (
    <div key={line} className="flex justify-between gap-4">
      <Skeleton className="h-5 w-28" />
      <Skeleton className="h-5 w-24" />
    </div>
  ))

export const OrderRoomSkeleton = () => (
  <div role="status" className="flex flex-col gap-6">
    <span className="sr-only">Loading the order</span>
    <div className="flex flex-wrap items-center gap-3">
      <Skeleton className="h-8 w-56" />
      <Skeleton className="h-5 w-28 rounded-full" />
    </div>
    <div className="grid items-start gap-6 lg:grid-cols-5">
      <div className="flex flex-col gap-6 lg:col-span-3">
        <Card>
          <div className="flex justify-between gap-3">
            <Skeleton className="h-4 w-32" />
            <Skeleton className="h-5 w-24" />
          </div>
          <Skeleton className="h-7 w-48" />
          <Skeleton className="h-5 w-full" />
        </Card>
        <Card>
          <Skeleton className="h-4 w-12" />
          <Skeleton className="h-5 w-3/4" />
        </Card>
        <Card>
          <Skeleton className="h-4 w-14" />
          <Skeleton className="h-5 w-3/4" />
        </Card>
      </div>
      <div className="flex flex-col gap-6 lg:col-span-2">
        <Card>
          <Skeleton className="h-4 w-20" />
          <Lines count={10} />
        </Card>
        <Card>
          <Skeleton className="h-4 w-16" />
          <Skeleton className="h-10 w-full" />
        </Card>
      </div>
    </div>
  </div>
)
