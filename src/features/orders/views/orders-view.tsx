"use client"

import { useId } from "react"
import { Invoice01Icon } from "@hugeicons/core-free-icons"

import { FilterMenu } from "@/components/shared/filter-menu"
import { LoadError } from "@/components/shared/load-error"
import { LoadMore } from "@/components/shared/load-more"
import { NoData } from "@/components/shared/no-data"
import { Button } from "@/components/ui/button"
import { ORDER_STATES } from "@/domain/order"

import { useOrderFilters } from "../hooks/use-order-filters"
import { useOrders } from "../hooks/use-orders"
import { OrderList } from "../ui/order-list"
import { OrderListSkeleton } from "../ui/order-list-skeleton"
import { STATE_LABELS } from "../utils/order-text"

const STATES = ORDER_STATES.map((code) => ({ code, name: STATE_LABELS[code] }))
const ROLES = [
  { code: "buyer", name: "I buy" },
  { code: "seller", name: "I sell" },
]

const Section = ({
  title,
  pages,
}: {
  title: string
  pages: ReturnType<typeof useOrders>
}) => {
  const id = useId()
  const { data, isError, isFetching, refetch, ...rest } = pages
  const orders = data?.pages.flatMap((page) => page.orders)

  return (
    <section aria-labelledby={id} className="flex flex-col gap-4">
      <h2 id={id} className="font-medium">
        {title}
      </h2>
      {orders ? (
        orders.length > 0 ? (
          <OrderList orders={orders} label={title} />
        ) : (
          <p className="text-sm text-muted-foreground">None right now.</p>
        )
      ) : isError ? (
        <LoadError
          what="your orders"
          isRetrying={isFetching}
          onRetry={refetch}
        />
      ) : (
        <OrderListSkeleton />
      )}
      {orders && <LoadMore what="orders" {...rest} />}
    </section>
  )
}

export const OrdersView = () => {
  const { filters, hasFilters, ...choose } = useOrderFilters()
  const waiting = useOrders(filters, true)
  const others = useOrders(filters, false)
  const isEmpty = [waiting, others].every(
    ({ data }) => data?.pages[0]?.orders.length === 0
  )

  return (
    <div className="flex flex-col gap-6">
      <h1 className="headline text-2xl">Orders</h1>
      <div
        role="group"
        aria-label="Filters"
        className="flex flex-wrap items-center gap-3"
      >
        <FilterMenu
          label="Status"
          value={filters.state}
          options={STATES}
          onValueChange={choose.chooseState}
        />
        <FilterMenu
          label="Side"
          value={filters.role}
          options={ROLES}
          onValueChange={choose.chooseRole}
        />
        {hasFilters && (
          <Button variant="outline" size="lg" onClick={choose.clear}>
            Clear filters
          </Button>
        )}
      </div>
      {isEmpty ? (
        <NoData
          icon={Invoice01Icon}
          title={hasFilters ? "No orders with these filters" : "No orders yet"}
          description={
            hasFilters
              ? "Change or clear the filters to see more."
              : "Accept an offer in the market, or wait until somebody accepts yours."
          }
        />
      ) : (
        <>
          <Section title="Needs my action" pages={waiting} />
          <Section title="Other orders" pages={others} />
        </>
      )}
    </div>
  )
}
