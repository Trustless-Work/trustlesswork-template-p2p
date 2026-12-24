"use client"

import { useId } from "react"

import { CurrencyChoice } from "@/components/shared/currency-choice"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { ChoiceGroup, ChoiceOption } from "@/components/ui/choice-option"
import { FieldError } from "@/components/ui/field"
import { Form } from "@/components/ui/form"
import { Notice } from "@/components/ui/notice"
import type { FeePercents } from "@/domain/money"
import { type OfferDirection, PAYMENT_WINDOWS } from "@/domain/offer"
import type { EscrowAsset } from "@/types"

import { useOfferForm } from "../hooks/use-offer-form"
import { describeOfferError } from "../utils/describe-offer-error"
import { BalanceWarning } from "./balance-warning"
import { OfferFields } from "./offer-fields"
import { OfferMethods } from "./offer-methods"
import { OfferSummary } from "./offer-summary"

interface OfferFormProps {
  address: string
  asset: EscrowAsset
  fees: FeePercents
}

export const OfferForm = ({ address, asset, fees }: OfferFormProps) => {
  const id = useId()
  const { form, values, isPublishing, error, ...actions } = useOfferForm()
  const { direction, fiatCurrency } = values
  const { paymentMethods: methodsError } = form.formState.errors
  const failure = error && describeOfferError(error)

  return (
    <Form {...form}>
      <form
        noValidate
        className="grid items-start gap-6 lg:grid-cols-5"
        onSubmit={actions.onSubmit}
      >
        <Card className="min-w-0 gap-8 lg:col-span-3">
          <div className="flex flex-col gap-3">
            <p id={`${id}-side`} className="label-mono text-muted-foreground">
              I want to
            </p>
            <ChoiceGroup<OfferDirection>
              variant="segment"
              aria-labelledby={`${id}-side`}
              value={direction}
              onValueChange={actions.chooseDirection}
            >
              <ChoiceOption value="SELL" variant="segment">
                Sell {asset.code}
              </ChoiceOption>
              <ChoiceOption value="BUY" variant="segment">
                Buy {asset.code}
              </ChoiceOption>
            </ChoiceGroup>
          </div>
          <CurrencyChoice
            value={fiatCurrency}
            onValueChange={actions.chooseCurrency}
          />
          <div
            role="group"
            aria-labelledby={`${id}-methods`}
            aria-describedby={methodsError && `${id}-methods-error`}
            className="flex flex-col gap-3"
          >
            <p
              id={`${id}-methods`}
              className="label-mono text-muted-foreground"
            >
              Payment methods
            </p>
            <OfferMethods
              direction={direction}
              currency={fiatCurrency}
              value={values.paymentMethods}
              onValueChange={(methods) =>
                form.setValue("paymentMethods", methods)
              }
            />
            <FieldError id={`${id}-methods-error`} errors={[methodsError]} />
          </div>
          <OfferFields assetCode={asset.code} currency={fiatCurrency} />
          {direction === "SELL" && (
            <BalanceWarning
              address={address}
              asset={asset}
              totalAmount={values.totalAmount}
            />
          )}
          <div className="flex flex-col gap-3">
            <p id={`${id}-window`} className="label-mono text-muted-foreground">
              Time to pay, in minutes
            </p>
            <ChoiceGroup
              variant="segment"
              aria-labelledby={`${id}-window`}
              value={String(values.paymentWindowMinutes)}
              onValueChange={(minutes: string) =>
                form.setValue("paymentWindowMinutes", Number(minutes))
              }
            >
              {PAYMENT_WINDOWS.map((minutes) => (
                <ChoiceOption
                  key={minutes}
                  value={String(minutes)}
                  variant="segment"
                >
                  <span className="font-mono">{minutes}</span>
                </ChoiceOption>
              ))}
            </ChoiceGroup>
            <p className="text-sm text-muted-foreground">
              How long the buyer has to pay after the deposit.
            </p>
          </div>
        </Card>
        <div className="flex min-w-0 flex-col gap-6 lg:col-span-2">
          <OfferSummary offer={values} assetCode={asset.code} fees={fees} />
          <Notice title="Publishing does not move funds">
            The seller deposits in escrow later, for each order.
          </Notice>
          {failure && (
            <Notice variant="error" title={failure.title}>
              {failure.description}
            </Notice>
          )}
          <Button type="submit" size="lg" disabled={isPublishing}>
            {isPublishing ? "Publishing…" : "Publish offer"}
          </Button>
        </div>
      </form>
    </Form>
  )
}
