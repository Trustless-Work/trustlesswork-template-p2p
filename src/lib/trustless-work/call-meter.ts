import "server-only"

import { AsyncLocalStorage } from "node:async_hooks"

import { parseRetryAfter } from "./errors"

/**
 * The Trustless Work calls one run made, counted at the fetch, so a call whose error a caller
 * swallows is still counted, and its 429 still seen (contracts/webhooks-api.md, research.md §6).
 */
export interface CallMeter {
  /** Requests sent, whatever their answer. */
  calls: number
  /** True after the first 429 of the run. */
  rateLimited: boolean
  /** `Retry-After` of the first 429, in seconds; null when absent or unreadable. */
  retryAfterSeconds: number | null
}

const meters = new AsyncLocalStorage<CallMeter>()

export function newCallMeter(): CallMeter {
  return { calls: 0, rateLimited: false, retryAfterSeconds: null }
}

/** Runs `work` with every Trustless Work call inside it counted on `meter`. */
export function withCallMeter<T>(
  meter: CallMeter,
  work: () => Promise<T>
): Promise<T> {
  return meters.run(meter, work)
}

/** Called by the adapter before each request. Outside a metered run it does nothing. */
export function noteCall(): void {
  const meter = meters.getStore()
  if (meter) meter.calls += 1
}

/** Called by the adapter with each answer. */
export function noteAnswer(status: number, retryAfter: string | null): void {
  const meter = meters.getStore()
  if (!meter || status !== 429 || meter.rateLimited) return
  meter.rateLimited = true
  meter.retryAfterSeconds = parseRetryAfter(retryAfter)
}
