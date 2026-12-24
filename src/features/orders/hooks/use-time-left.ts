"use client"

import { useEffect, useState } from "react"

const SECOND_MS = 1_000

/** Milliseconds until the deadline, by the clock of the server. Null without a deadline. */
export function useTimeLeft({
  deadlineAt,
  clockOffset,
}: {
  readonly deadlineAt: string | null
  readonly clockOffset: number
}): number | null {
  const [now, setNow] = useState(() => Date.now())
  const left =
    deadlineAt === null
      ? null
      : Math.max(0, Date.parse(deadlineAt) - now - clockOffset)
  const isRunning = left !== null && left > 0

  useEffect(() => {
    if (!isRunning) return
    const timer = setInterval(() => setNow(Date.now()), SECOND_MS)
    return () => clearInterval(timer)
  }, [isRunning])

  return left
}
