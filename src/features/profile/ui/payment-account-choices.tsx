"use client"

import { useId } from "react"

import { CurrencyChoice } from "@/components/shared/currency-choice"
import { ChoiceGroup, ChoiceOption } from "@/components/ui/choice-option"
import type { PaymentMethod } from "@/domain/payment-method"

interface PaymentAccountChoicesProps {
  currency: string
  onCurrencyChange: (currency: string) => void
  methodCode: string | undefined
  methods: readonly PaymentMethod[]
  onMethodChange: (code: string) => void
}

export const PaymentAccountChoices = ({
  currency,
  onCurrencyChange,
  methodCode,
  methods,
  onMethodChange,
}: PaymentAccountChoicesProps) => {
  const id = useId()

  return (
    <>
      <CurrencyChoice value={currency} onValueChange={onCurrencyChange} />
      <div className="flex flex-col gap-3">
        <p id={`${id}-method`} className="label-mono text-muted-foreground">
          Payment method
        </p>
        <ChoiceGroup
          aria-labelledby={`${id}-method`}
          value={methodCode ?? ""}
          onValueChange={onMethodChange}
        >
          {methods.map(({ code, name }) => (
            <ChoiceOption key={code} value={code}>
              {name}
            </ChoiceOption>
          ))}
        </ChoiceGroup>
      </div>
    </>
  )
}
