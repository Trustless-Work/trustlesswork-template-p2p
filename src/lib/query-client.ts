import { QueryClient } from "@tanstack/react-query"

import { HttpError } from "@/lib/http"

const MAX_RETRIES = 2

function shouldRetry(failureCount: number, error: Error): boolean {
  return (
    failureCount < MAX_RETRIES &&
    error instanceof HttpError &&
    (error.kind === "network" || error.kind === "server")
  )
}

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: { queries: { retry: shouldRetry } },
  })
}
