"use client"

import { useTimeLeft } from "../hooks/use-time-left"

const SECOND_MS = 1_000

const twoDigits = (value: number) => String(value).padStart(2, "0")

/** `14:59`, by the clock of the server. */
export const TimeLeft = (props: Parameters<typeof useTimeLeft>[0]) => {
  const left = useTimeLeft(props)
  if (left === null) return <span className="text-muted-foreground">—</span>
  if (left === 0) return <span>Time is up</span>

  const seconds = Math.ceil(left / SECOND_MS)
  return (
    <span role="timer" className="font-mono tabular-nums">
      {twoDigits(Math.floor(seconds / 60))}:{twoDigits(seconds % 60)}
    </span>
  )
}
