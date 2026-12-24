import { Card } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"

import { ORDER_COLUMNS } from "./order-list"

const ROWS = [1, 2, 3]

const TwoLines = () => (
  <div className="flex flex-col gap-1">
    <Skeleton className="h-5 w-24" />
    <Skeleton className="h-4 w-20" />
  </div>
)

export const OrderListSkeleton = () => (
  <div role="status">
    <span className="sr-only">Loading your orders</span>
    <div className="flex flex-col gap-4 md:hidden">
      {ROWS.map((row) => (
        <Card key={row}>
          <div className="flex items-start justify-between gap-3">
            <Skeleton className="h-6 w-32" />
            <Skeleton className="h-5 w-28 rounded-full" />
          </div>
          <div className="grid grid-cols-2 gap-4">
            {[1, 2, 3].map((detail) => (
              <div key={detail} className="flex flex-col gap-1">
                <Skeleton className="h-4 w-16" />
                {detail < 3 ? <TwoLines /> : <Skeleton className="h-5 w-12" />}
              </div>
            ))}
          </div>
        </Card>
      ))}
    </div>
    <Card className="hidden p-0 md:block" aria-hidden>
      <Table className="table-fixed">
        <TableHeader>
          <TableRow>
            {ORDER_COLUMNS.map((column) => (
              <TableHead key={column}>{column}</TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {ROWS.map((row) => (
            <TableRow key={row}>
              <TableCell>
                <Skeleton className="h-5 w-32" />
              </TableCell>
              <TableCell>
                <TwoLines />
              </TableCell>
              <TableCell>
                <TwoLines />
              </TableCell>
              <TableCell>
                <Skeleton className="h-5 w-28 rounded-full" />
              </TableCell>
              <TableCell>
                <Skeleton className="h-5 w-12" />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Card>
  </div>
)
