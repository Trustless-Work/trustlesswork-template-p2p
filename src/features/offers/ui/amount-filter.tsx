"use client"

import { useEffect, useId, useRef, useState } from "react"

import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { marketFiltersSchema } from "@/lib/schemas/market-filters.schema"

const TYPING_MS = 400

interface AmountFilterProps {
  assetCode: string
  initialValue: string | undefined
  onValueChange: (amount: string | undefined) => void
}

/** Waits until the person stops typing: each change asks the server. */
export const AmountFilter = ({
  assetCode,
  initialValue = "",
  onValueChange,
}: AmountFilterProps) => {
  const id = useId()
  const [text, setText] = useState(initialValue)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const amount = text.trim() || undefined
  const isValid = marketFiltersSchema.safeParse({ amount }).success

  useEffect(() => () => clearTimeout(timer.current), [])

  const change = (next: string) => {
    setText(next)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      const filters = marketFiltersSchema.safeParse({
        amount: next.trim() || undefined,
      })
      onValueChange(filters.data?.amount)
    }, TYPING_MS)
  }

  return (
    <div className="flex w-full flex-col gap-2 sm:w-56">
      <Label htmlFor={id}>Amount in {assetCode}</Label>
      <Input
        id={id}
        inputMode="decimal"
        placeholder="Any amount"
        autoComplete="off"
        maxLength={40}
        value={text}
        onChange={(event) => change(event.target.value)}
        aria-invalid={!isValid}
        aria-describedby={isValid ? undefined : `${id}-problem`}
      />
      {!isValid && (
        <p
          id={`${id}-problem`}
          role="alert"
          className="text-sm text-destructive"
        >
          Enter an amount above 0, like 25.5
        </p>
      )}
    </div>
  )
}
