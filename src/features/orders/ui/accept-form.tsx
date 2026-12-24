"use client"

import { useId } from "react"

import { Figures } from "@/components/shared/figures"
import { Button } from "@/components/ui/button"
import { ChoiceGroup, ChoiceOption } from "@/components/ui/choice-option"
import { DialogBody, DialogFooter } from "@/components/ui/dialog"
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form"
import { Input } from "@/components/ui/input"
import { Notice } from "@/components/ui/notice"
import type { FeePercents } from "@/domain/money"
import {
  CONFIRMATION_WINDOW_MINUTES,
  DEPOSIT_WINDOW_MINUTES,
} from "@/domain/order-state-machine"
import { amountText, methodsText } from "@/helpers/trade-text.helper"
import type { DecimalAmount } from "@/types"

import { useAcceptForm } from "../hooks/use-accept-form"
import { describeAcceptError } from "../utils/describe-accept-error"
import {
  type AmountUnit,
  limitsOf,
  type OfferToAccept,
  type OrderPlan,
} from "../utils/plan-order"
import { AccountChoice, MethodChoice } from "./payment-choice"

interface AcceptFormProps {
  offer: OfferToAccept
  fees: FeePercents
}

const NextSteps = ({ offer }: { offer: OfferToAccept }) => {
  const isBuyer = offer.direction === "SELL"
  const { assetCode, paymentWindowMinutes } = offer
  const steps = isBuyer
    ? [
        `The seller deposits the ${assetCode} in escrow`,
        "You pay the seller, outside this app",
        "The seller confirms, and the escrow is released to you",
      ]
    : [
        `You deposit the ${assetCode} in escrow`,
        "The buyer pays you, outside this app",
        "You confirm, and the escrow is released to the buyer",
      ]
  const minutes = [
    DEPOSIT_WINDOW_MINUTES,
    paymentWindowMinutes,
    CONFIRMATION_WINDOW_MINUTES,
  ]

  return (
    <div className="flex flex-col gap-4 p-6 md:pt-0">
      <h3 className="label-mono text-muted-foreground">What happens next</h3>
      <ol className="flex flex-col gap-4 text-sm">
        {steps.map((step, index) => (
          <li key={step} className="flex items-start gap-3">
            <span
              aria-hidden
              className="flex size-6 shrink-0 items-center justify-center rounded-full border font-mono text-xs"
            >
              {index + 1}
            </span>
            <span className="min-w-0 flex-1 pt-0.5">{step}</span>
            <span className="shrink-0 pt-0.5 font-mono text-muted-foreground">
              <span className="sr-only">, within </span>
              {minutes[index]} min
            </span>
          </li>
        ))}
      </ol>
    </div>
  )
}

const BigFigure = ({ label, value }: { label: string; value: string }) => (
  <div className="flex flex-col gap-1.5">
    <dt className="text-sm text-muted-foreground">{label}</dt>
    <dd className="headline text-2xl break-words">{value}</dd>
  </div>
)

interface SummaryProps extends AcceptFormProps {
  plan: OrderPlan | null
  methodCode: string
}

/** Everything that the order freezes (BR-07). */
const Summary = ({ offer, fees, plan, methodCode }: SummaryProps) => {
  const { assetCode, fiatCurrency, price, paymentWindowMinutes } = offer
  const isBuyer = offer.direction === "SELL"
  const asset = (amount: DecimalAmount | undefined) =>
    amountText(amount ?? null, assetCode)
  const fiat = amountText(plan?.fiatAmount ?? null, fiatCurrency)
  const deposit = asset(plan?.assetAmount)
  const net = asset(plan?.net)

  return (
    <div className="flex flex-col gap-6 border-y bg-muted/50 p-6 md:row-span-2 md:border-y-0 md:border-s">
      <h3 className="label-mono text-muted-foreground">
        Fixed when you confirm
      </h3>
      <dl className="flex flex-col gap-5">
        <BigFigure
          label={isBuyer ? "You pay" : "You deposit"}
          value={isBuyer ? fiat : deposit}
        />
        <BigFigure
          label={isBuyer ? "You receive, estimated" : "You are paid"}
          value={isBuyer ? net : fiat}
        />
      </dl>
      <div className="border-t pt-6">
        <Figures
          rows={[
            { label: "Price", value: amountText(price, fiatCurrency) },
            {
              label: "Payment method",
              value: methodCode ? methodsText([methodCode]) : "Not chosen",
            },
            { label: "Time to pay", value: `${paymentWindowMinutes} min` },
          ]}
        />
      </div>
      <div className="flex flex-col gap-4 border-t pt-6">
        <Figures
          rows={[
            ...(isBuyer
              ? [{ label: "The seller deposits", value: deposit }]
              : []),
            {
              label: `Trustless Work fee, ${fees.protocolFeePercent} %`,
              value: asset(plan?.protocolFee),
            },
            {
              label: `Platform fee, ${fees.platformFeePercent} %`,
              value: asset(plan?.platformFee),
            },
            ...(isBuyer
              ? []
              : [{ label: "The buyer receives, estimated", value: net }]),
          ]}
        />
        <p className="text-sm text-muted-foreground">
          Both fees also apply if the {assetCode} returns to the seller.
        </p>
      </div>
    </div>
  )
}

export const AcceptForm = ({ offer, fees }: AcceptFormProps) => {
  const id = useId()
  const { form, values, plan, isCreating, error, ...actions } = useAcceptForm(
    offer,
    fees
  )
  const { assetCode, fiatCurrency, methodCodes } = offer
  const { methodCode: methodError, accountId: accountError } =
    form.formState.errors
  const isBuyer = offer.direction === "SELL"
  const isFiat = values.unit === "fiat"
  const unitCode = isFiat ? fiatCurrency : assetCode
  const { min, max } = limitsOf(offer, values.unit)
  const failure = error && describeAcceptError(error)

  return (
    <Form {...form}>
      <form
        noValidate
        className="flex min-h-0 flex-1 flex-col"
        onSubmit={actions.onSubmit}
      >
        <DialogBody className="grid grid-cols-1 content-start md:grid-cols-2 md:grid-rows-[auto_1fr]">
          <div className="flex min-w-0 flex-col gap-6 p-6">
            <div className="flex flex-col gap-3">
              <p id={`${id}-unit`} className="label-mono text-muted-foreground">
                Write the amount in
              </p>
              <ChoiceGroup<AmountUnit>
                variant="segment"
                aria-labelledby={`${id}-unit`}
                value={values.unit}
                onValueChange={actions.chooseUnit}
              >
                <ChoiceOption value="asset" variant="segment">
                  <span className="font-mono">{assetCode}</span>
                </ChoiceOption>
                <ChoiceOption value="fiat" variant="segment">
                  <span className="font-mono">{fiatCurrency}</span>
                </ChoiceOption>
              </ChoiceGroup>
            </div>
            <FormField
              name="amount"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Amount in {unitCode}</FormLabel>
                  <FormControl>
                    <Input
                      inputMode="decimal"
                      placeholder="0.00"
                      autoComplete="off"
                      maxLength={40}
                      className="font-mono"
                      {...field}
                    />
                  </FormControl>
                  <FormDescription>
                    Between {amountText(min, unitCode)} and{" "}
                    {amountText(max, unitCode)}.
                  </FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
            {isBuyer ? (
              methodCodes.length > 1 && (
                <MethodChoice
                  methodCodes={methodCodes}
                  value={values.methodCode}
                  onValueChange={actions.chooseMethod}
                  error={methodError?.message}
                />
              )
            ) : (
              <AccountChoice
                methodCodes={methodCodes}
                currency={fiatCurrency}
                value={values.accountId ?? ""}
                onValueChange={actions.chooseAccount}
                error={accountError?.message}
              />
            )}
          </div>
          <Summary
            offer={offer}
            fees={fees}
            plan={plan}
            methodCode={values.methodCode}
          />
          <NextSteps offer={offer} />
        </DialogBody>
        <DialogFooter>
          {failure && (
            <Notice variant="error" title={failure.title}>
              {failure.description}
            </Notice>
          )}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-muted-foreground">
              Creating the order does not move funds.
            </p>
            <Button type="submit" size="lg" disabled={isCreating}>
              {isCreating ? "Creating…" : "Confirm order"}
            </Button>
          </div>
        </DialogFooter>
      </form>
    </Form>
  )
}
