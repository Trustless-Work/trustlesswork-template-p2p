"use client"

import { useEffect, useRef } from "react"
import { useWatch } from "react-hook-form"

import { Button } from "@/components/ui/button"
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

import { usePaymentAccountForm } from "../hooks/use-payment-account-form"
import type { OwnPaymentAccount } from "../schemas/profile.schema"
import { describeRequestError } from "../utils/describe-request-error"
import { PaymentAccountChoices } from "./payment-account-choices"

interface PaymentAccountFormProps {
  /** The account to edit. Without it, the form adds one. */
  account?: OwnPaymentAccount
  onClose: () => void
}

export const PaymentAccountForm = ({
  account,
  onClose,
}: PaymentAccountFormProps) => {
  const { form, method, methods, isSaving, error, ...actions } =
    usePaymentAccountForm(account, onClose)
  const currency = useWatch({ control: form.control, name: "fiatCurrency" })
  const title = useRef<HTMLHeadingElement>(null)
  const failure = error && describeRequestError(error)

  useEffect(() => title.current?.focus(), [])

  return (
    <Form {...form}>
      <form
        noValidate
        autoComplete="off"
        className="flex flex-col gap-6"
        onSubmit={actions.onSubmit}
      >
        <h3 ref={title} tabIndex={-1} className="font-medium outline-none">
          {account ? `Edit ${account.label}` : "New account"}
        </h3>
        {account ? (
          <p className="text-sm text-muted-foreground">
            {method?.name} · {currency}. To use another method or currency, add
            another account. Orders you already have keep the old details.
          </p>
        ) : (
          <PaymentAccountChoices
            currency={currency}
            onCurrencyChange={actions.chooseCurrency}
            methodCode={method?.code}
            methods={methods}
            onMethodChange={actions.chooseMethod}
          />
        )}
        {method?.fields.map(({ name, label, hint, example, inputMode }) => (
          <FormField
            key={`${method.code}-${name}`}
            control={form.control}
            name={`details.${name}`}
            render={({ field }) => (
              <FormItem>
                <FormLabel>{label}</FormLabel>
                <FormControl>
                  <Input
                    inputMode={inputMode}
                    autoComplete="off"
                    spellCheck={false}
                    placeholder={`e.g. ${example}`}
                    {...field}
                  />
                </FormControl>
                {hint && <FormDescription>{hint}</FormDescription>}
                <FormMessage />
              </FormItem>
            )}
          />
        ))}
        <FormField
          control={form.control}
          name="label"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Label</FormLabel>
              <FormControl>
                <Input
                  autoComplete="off"
                  placeholder="e.g. My savings account"
                  {...field}
                />
              </FormControl>
              <FormDescription>
                To tell your accounts apart. Only you see it.
              </FormDescription>
              <FormMessage />
            </FormItem>
          )}
        />
        {failure && (
          <Notice variant="error" title={failure.title}>
            {failure.description}
          </Notice>
        )}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={isSaving}>
            {isSaving ? "Saving…" : "Save account"}
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            disabled={isSaving}
          >
            Cancel
          </Button>
        </div>
      </form>
    </Form>
  )
}
