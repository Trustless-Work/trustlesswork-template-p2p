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

import { MARKET_COLUMNS } from "./market-list"

const ROWS = [1, 2, 3, 4]
const CELLS = ["w-20", "w-32", "w-24", "w-28", "w-14"]

export const MarketListSkeleton = () => (
  <div role="status">
    <span className="sr-only">Loading offers</span>
    <div className="flex flex-col gap-4 md:hidden">
      {ROWS.map((row) => (
        <Card key={row}>
          <div className="flex items-start justify-between gap-3">
            <div className="flex flex-col gap-1">
              <Skeleton className="h-6 w-28" />
              <Skeleton className="h-4 w-20" />
            </div>
            <Skeleton className="h-6 w-20" />
          </div>
          <div className="grid grid-cols-2 gap-4">
            {[1, 2, 3, 4].map((detail) => (
              <div key={detail} className="flex flex-col gap-1">
                <Skeleton className="h-4 w-16" />
                <Skeleton className="h-5 w-28" />
              </div>
            ))}
          </div>
          <Skeleton className="h-8 rounded-full" />
        </Card>
      ))}
    </div>
    <Card className="hidden p-0 md:block" aria-hidden>
      <Table>
        <TableHeader>
          <TableRow>
            {MARKET_COLUMNS.map((column) => (
              <TableHead key={column}>{column}</TableHead>
            ))}
            <TableHead />
          </TableRow>
        </TableHeader>
        <TableBody>
          {ROWS.map((row) => (
            <TableRow key={row}>
              <TableCell>
                <div className="flex flex-col gap-1">
                  <Skeleton className="h-5 w-28" />
                  <Skeleton className="h-4 w-20" />
                </div>
              </TableCell>
              {CELLS.map((width, index) => (
                <TableCell key={index}>
                  <Skeleton className={`h-5 ${width}`} />
                </TableCell>
              ))}
              <TableCell>
                <Skeleton className="ms-auto h-8 w-14 rounded-full" />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Card>
  </div>
)
