"use client"

import { useId } from "react"
import Link from "next/link"

import { LoadError } from "@/components/shared/load-error"
import { buttonVariants } from "@/components/ui/button"
import { ChoiceGroup, ChoiceOption } from "@/components/ui/choice-option"
import { FieldError } from "@/components/ui/field"
import { Notice } from "@/components/ui/notice"
import { Skeleton } from "@/components/ui/skeleton"
import { methodsText } from "@/helpers/trade-text.helper"
import { usePaymentAccounts } from "@/hooks/use-payment-accounts"

interface PaymentChoiceProps {
  value: string
  error: string | undefined
}

interface GroupProps extends PaymentChoiceProps {
  label: string
  onValueChange: (value: string) => void
  options: ReadonlyArray<{
    readonly value: string
    readonly text: string
    readonly detail?: string
  }>
}

const Group = ({ label, error, options, ...group }: GroupProps) => {
  const id = useId()

  return (
    <div className="flex flex-col gap-3">
      <p id={id} className="label-mono text-muted-foreground">
        {label}
      </p>
      <ChoiceGroup
        aria-labelledby={id}
        aria-describedby={error && `${id}-error`}
        {...group}
      >
        {options.map(({ value, text, detail }) => (
          <ChoiceOption key={value} value={value}>
            <span className="min-w-0 break-words">
              {text} {detail && <span className="font-mono">{detail}</span>}
            </span>
          </ChoiceOption>
        ))}
      </ChoiceGroup>
      <FieldError id={`${id}-error`}>{error}</FieldError>
    </div>
  )
}

interface MethodChoiceProps extends PaymentChoiceProps {
  methodCodes: readonly string[]
  onValueChange: (methodCode: string) => void
}

/** For a buyer: how they pay. */
export const MethodChoice = ({ methodCodes, ...props }: MethodChoiceProps) => (
  <Group
    label="How you pay"
    options={methodCodes.map((code) => ({
      value: code,
      text: methodsText([code]),
    }))}
    {...props}
  />
)

interface AccountChoiceProps extends PaymentChoiceProps {
  methodCodes: readonly string[]
  currency: string
  onValueChange: (accountId: string, methodCode: string) => void
}

/** For a seller: where they are paid. */
export const AccountChoice = ({
  methodCodes,
  currency,
  onValueChange,
  ...props
}: AccountChoiceProps) => {
  const { data, isError, isFetching, refetch } = usePaymentAccounts()
  if (!data) {
    return isError ? (
      <LoadError
        what="your payment accounts"
        isRetrying={isFetching}
        onRetry={refetch}
      />
    ) : (
      <div role="status" className="flex flex-col gap-3">
        <span className="sr-only">Loading your payment accounts</span>
        <Skeleton className="h-4 w-32" />
        <Skeleton className="h-11 rounded-control" />
      </div>
    )
  }

  const accounts = data.filter(
    ({ methodCode, fiatCurrency }) =>
      fiatCurrency === currency && methodCodes.includes(methodCode)
  )
  if (accounts.length === 0) {
    return (
      <Notice
        title="Add a payment account first"
        action={
          <Link
            href="/profile"
            className={buttonVariants({ variant: "outline", size: "sm" })}
          >
            Go to my profile
          </Link>
        }
      >
        The buyer pays you there. This offer takes {methodsText(methodCodes)} in{" "}
        {currency}.
      </Notice>
    )
  }

  return (
    <Group
      label="Where you are paid"
      options={accounts.map(({ id, methodCode, label, maskedValue }) => ({
        value: id,
        text: `${methodsText([methodCode])} · ${label}`,
        detail: maskedValue,
      }))}
      onValueChange={(id) => {
        const account = accounts.find((each) => each.id === id)
        if (account) onValueChange(id, account.methodCode)
      }}
      {...props}
    />
  )
}
