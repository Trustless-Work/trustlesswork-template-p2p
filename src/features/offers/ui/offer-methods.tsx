"use client"

import Link from "next/link"

import { Button, buttonVariants } from "@/components/ui/button"
import { Notice } from "@/components/ui/notice"
import { Skeleton } from "@/components/ui/skeleton"
import type { OfferDirection } from "@/domain/offer"
import { paymentMethodsFor } from "@/domain/payment-method"
import { usePaymentAccounts } from "@/hooks/use-payment-accounts"
import type { OfferFormValues } from "@/lib/schemas/offer.schema"

import { MethodOption } from "./method-option"

type ChosenMethods = OfferFormValues["paymentMethods"]

interface OfferMethodsProps {
  direction: OfferDirection
  currency: string
  value: ChosenMethods
  onValueChange: (methods: ChosenMethods) => void
}

const MethodsSkeleton = () => (
  <div role="status" className="flex flex-col gap-2">
    <span className="sr-only">Loading your payment accounts</span>
    <Skeleton className="h-11 rounded-control" />
    <Skeleton className="h-11 rounded-control" />
  </div>
)

/** A seller chooses among the methods where they have an account; a buyer, among all. */
export const OfferMethods = ({
  direction,
  currency,
  value,
  onValueChange,
}: OfferMethodsProps) => {
  const { data, isError, isFetching, refetch } = usePaymentAccounts()
  const isSale = direction === "SELL"

  if (isSale && !data) {
    return isError ? (
      <Notice
        variant="error"
        title="We could not read your payment accounts"
        action={
          <Button
            variant="outline"
            size="sm"
            onClick={() => refetch()}
            disabled={isFetching}
          >
            {isFetching ? "Trying…" : "Try again"}
          </Button>
        }
      >
        You need one to sell. Check your connection.
      </Notice>
    ) : (
      <MethodsSkeleton />
    )
  }

  const accounts = isSale
    ? (data ?? []).filter(({ fiatCurrency }) => fiatCurrency === currency)
    : []
  const accountsOf = (code: string) =>
    accounts.filter(({ methodCode }) => methodCode === code)
  const all = paymentMethodsFor(currency)
  const methods = isSale
    ? all.filter(({ code }) => accountsOf(code).length > 0)
    : all

  if (methods.length === 0) {
    return (
      <Notice
        title={`Add an account in ${currency} first`}
        action={
          <Link
            href="/profile"
            className={buttonVariants({ variant: "outline", size: "sm" })}
          >
            Go to my profile
          </Link>
        }
      >
        Buyers pay you there. You need one to publish a sell offer.
      </Notice>
    )
  }

  const choose = (code: string, paymentAccountId: string | null) =>
    onValueChange([
      ...value.filter(({ methodCode }) => methodCode !== code),
      { methodCode: code, paymentAccountId },
    ])

  return (
    <div className="flex flex-col gap-2">
      {methods.map((method) => {
        const { code } = method
        const chosen = value.find(({ methodCode }) => methodCode === code)
        return (
          <MethodOption
            key={code}
            method={method}
            isChosen={chosen !== undefined}
            onChosenChange={(isChosen) =>
              isChosen
                ? choose(code, accountsOf(code)[0]?.id ?? null)
                : onValueChange(
                    value.filter(({ methodCode }) => methodCode !== code)
                  )
            }
            accounts={accountsOf(code)}
            accountId={chosen?.paymentAccountId ?? null}
            onAccountChange={(id) => choose(code, id)}
          />
        )
      })}
      {methods.length < all.length && (
        <p className="text-sm text-muted-foreground">
          To accept other methods,{" "}
          <Link
            href="/profile"
            className="text-foreground underline underline-offset-4"
          >
            add an account
          </Link>{" "}
          in your profile.
        </p>
      )}
    </div>
  )
}
