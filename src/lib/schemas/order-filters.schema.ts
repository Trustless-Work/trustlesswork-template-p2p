import { z } from "zod"

import { ORDER_ROLES, ORDER_STATES } from "@/domain/order"

const filters = {
  state: z.enum(ORDER_STATES),
  /** Of the person who asks. */
  role: z.enum(ORDER_ROLES),
}

/** For the endpoint: a wrong filter is an error. */
export const orderFiltersSchema = z.object(filters).partial()

export type OrderFilters = z.output<typeof orderFiltersSchema>

/** For the address of the page: a wrong filter is ignored. */
export function readOrderFilters(params: URLSearchParams): OrderFilters {
  return {
    state: filters.state.safeParse(params.get("state")).data,
    role: filters.role.safeParse(params.get("role")).data,
  }
}
