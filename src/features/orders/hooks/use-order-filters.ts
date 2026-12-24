"use client"

import { useMemo } from "react"
import { useSearchParams } from "next/navigation"

import { changeAddress } from "@/helpers/query.helper"
import { readOrderFilters } from "@/lib/schemas/order-filters.schema"

/** The filters live in the address: a link or a reload shows the same orders. */
export function useOrderFilters() {
  const params = useSearchParams()
  const filters = useMemo(() => readOrderFilters(params), [params])

  return {
    filters,
    hasFilters: Object.values(filters).some((value) => value !== undefined),
    chooseState: (state: string | undefined) => changeAddress({ state }),
    chooseRole: (role: string | undefined) => changeAddress({ role }),
    clear: () => changeAddress({ state: undefined, role: undefined }),
  }
}
