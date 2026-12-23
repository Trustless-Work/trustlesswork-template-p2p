"use client"

import { useId } from "react"

import { ChoiceGroup, ChoiceOption } from "@/components/ui/choice-option"
import { FIAT_CURRENCIES, type PaymentMethod } from "@/domain/payment-method"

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
      <div className="flex flex-col gap-3">
        <p id={`${id}-currency`} className="label-mono text-muted-foreground">
          Currency
        </p>
        <ChoiceGroup
          variant="segment"
          className="grid grid-cols-2 sm:grid-cols-4"
          aria-labelledby={`${id}-currency`}
          value={currency}
          onValueChange={onCurrencyChange}
        >
          {FIAT_CURRENCIES.map(({ code, name }) => (
            <ChoiceOption key={code} value={code} variant="segment">
              <span className="font-mono">{code}</span>
              <span className="sr-only">{name}</span>
            </ChoiceOption>
          ))}
        </ChoiceGroup>
      </div>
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
