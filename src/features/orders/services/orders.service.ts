import type { z } from "zod"

import { withQuery } from "@/helpers/query.helper"
import { http } from "@/lib/http"
import type { newOrderSchema } from "@/lib/schemas/new-order.schema"
import type { OrderFilters } from "@/lib/schemas/order-filters.schema"

import { buyerPauseSchema } from "../schemas/buyer-pause.schema"
import {
  createdOrderSchema,
  type OrderDetail,
  orderDetailSchema,
  type OrderPage,
  orderPageSchema,
} from "../schemas/order-response.schema"

const ORDERS_PATH = "/api/orders"

const clockOffsetOf = (now: string) => Date.parse(now) - Date.now()

export async function listOrders(
  { state, role }: OrderFilters,
  needsAction: boolean,
  cursor: string | null,
  signal?: AbortSignal
): Promise<OrderPage> {
  const path = withQuery(ORDERS_PATH, {
    state,
    role,
    needsAction: String(needsAction),
    cursor,
  })
  const page = orderPageSchema.parse(await http.get(path, { signal }))
  const clockOffset = clockOffsetOf(page.now)

  return {
    orders: page.orders.map((order) => ({ ...order, clockOffset })),
    nextCursor: page.nextCursor,
  }
}

export async function readOrder(
  id: string,
  signal?: AbortSignal
): Promise<OrderDetail> {
  const path = `${ORDERS_PATH}/${encodeURIComponent(id)}`
  const order = orderDetailSchema.parse(await http.get(path, { signal }))
  return { ...order, clockOffset: clockOffsetOf(order.now) }
}

export async function createOrder(
  offerId: string,
  order: z.input<typeof newOrderSchema>
): Promise<string> {
  const response = await http.post(`/api/offers/${offerId}/orders`, order)
  return createdOrderSchema.parse(response).id
}

/** Until when the user cannot buy (OD-B24), or null. */
export async function readBuyerPause(
  signal?: AbortSignal
): Promise<string | null> {
  const me = buyerPauseSchema.parse(await http.get("/api/me", { signal }))
  return me.buyerPausedUntil ?? null
}
