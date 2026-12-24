"use client"

import { useId } from "react"

import { ChoiceGroup, ChoiceOption } from "@/components/ui/choice-option"
import { FIAT_CURRENCIES } from "@/domain/payment-method"

interface CurrencyChoiceProps {
  value: string
  onValueChange: (currency: string) => void
}

export const CurrencyChoice = ({
  value,
  onValueChange,
}: CurrencyChoiceProps) => {
  const id = useId()

  return (
    <div className="flex flex-col gap-3">
      <p id={id} className="label-mono text-muted-foreground">
        Currency
      </p>
      <ChoiceGroup
        variant="segment"
        className="grid grid-cols-2 sm:grid-cols-4"
        aria-labelledby={id}
        value={value}
        onValueChange={onValueChange}
      >
        {FIAT_CURRENCIES.map(({ code, name }) => (
          <ChoiceOption key={code} value={code} variant="segment">
            <span className="font-mono">{code}</span>
            <span className="sr-only">{name}</span>
          </ChoiceOption>
        ))}
      </ChoiceGroup>
    </div>
  )
}
