"use client"

import { useCallback, useMemo, useSyncExternalStore } from "react"
import { type QueryKey, useQueryClient } from "@tanstack/react-query"

/**
 * What the cache holds under `key`, read without a query of its own: it never asks the server and
 * never changes how the owner of the key reads it. An observer with `skipToken` would leave its
 * options on the query, so an `invalidateQueries` of the key would stop fetching (T038).
 */
export function useCachedData<T>(
  key: QueryKey,
  select: (data: unknown) => T
): T | undefined {
  const client = useQueryClient()
  const subscribe = useCallback(
    (onChange: () => void) => client.getQueryCache().subscribe(onChange),
    [client]
  )
  const data = useSyncExternalStore(
    subscribe,
    () => client.getQueryData(key),
    () => undefined
  )
  return useMemo(
    () => (data === undefined ? undefined : select(data)),
    [data, select]
  )
}
