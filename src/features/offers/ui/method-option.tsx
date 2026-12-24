"use client"

import { useId } from "react"

import { Checkbox } from "@/components/ui/checkbox"
import {
  ChoiceGroup,
  ChoiceOption,
  choiceOptionVariants,
} from "@/components/ui/choice-option"
import type { PaymentMethod } from "@/domain/payment-method"
import type { PaymentAccountSummary } from "@/lib/schemas/payment-account-list.schema"

interface MethodOptionProps {
  method: PaymentMethod
  isChosen: boolean
  onChosenChange: (isChosen: boolean) => void
  /** Of the seller, for this method. Empty for a buyer. */
  accounts: readonly PaymentAccountSummary[]
  accountId: string | null
  onAccountChange: (id: string) => void
}

export const MethodOption = ({
  method,
  isChosen,
  onChosenChange,
  accounts,
  accountId,
  onAccountChange,
}: MethodOptionProps) => {
  const id = useId()
  const [first] = accounts

  return (
    <div className="flex flex-col gap-3">
      <label className={choiceOptionVariants()}>
        <Checkbox checked={isChosen} onCheckedChange={onChosenChange} />
        <span>{method.name}</span>
        {accounts.length === 1 && first && (
          <span className="ms-auto min-w-0 text-end break-words text-muted-foreground">
            {first.label} <span className="font-mono">{first.maskedValue}</span>
          </span>
        )}
      </label>
      {isChosen && accounts.length > 1 && (
        <div className="flex flex-col gap-3 ps-7">
          <p id={id} className="text-sm text-muted-foreground">
            Account where you are paid by {method.name}
          </p>
          <ChoiceGroup
            aria-labelledby={id}
            value={accountId ?? ""}
            onValueChange={onAccountChange}
          >
            {accounts.map(({ id: value, label, maskedValue }) => (
              <ChoiceOption key={value} value={value}>
                <span className="min-w-0 break-words">
                  {label} <span className="font-mono">{maskedValue}</span>
                </span>
              </ChoiceOption>
            ))}
          </ChoiceGroup>
        </div>
      )}
    </div>
  )
}
