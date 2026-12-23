"use client"

import { useForm, useWatch } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { useMutation } from "@tanstack/react-query"
import { toast } from "sonner"

import {
  findPaymentMethod,
  type PaymentMethod,
  paymentMethodsFor,
} from "@/domain/payment-method"
import {
  type NewPaymentAccount,
  type PaymentAccountInput,
  paymentAccountSchema,
} from "@/lib/schemas/payment-account.schema"

import type { OwnPaymentAccount } from "../schemas/profile.schema"
import {
  createPaymentAccount,
  updatePaymentAccount,
} from "../services/profile.service"
import { useRefreshPaymentAccounts } from "./use-payment-accounts"

const FIRST_CHOICE = { fiatCurrency: "EUR", methodCode: "SEPA" }

/** Every field of the method, keeping what both methods ask for. */
function detailsFor(
  method: PaymentMethod | undefined,
  current: Readonly<Record<string, string>>
): Record<string, string> {
  const fields = method?.fields ?? []
  return Object.fromEntries(
    fields.map(({ name }) => [name, current[name] ?? ""])
  )
}

function toValues(account?: OwnPaymentAccount): PaymentAccountInput {
  const { methodCode, fiatCurrency } = account ?? FIRST_CHOICE
  return {
    methodCode,
    fiatCurrency,
    label: account?.label ?? "",
    details: detailsFor(findPaymentMethod(methodCode), account?.details ?? {}),
  }
}

/** Adds an account, or edits the given one: its method and currency stay. */
export function usePaymentAccountForm(
  account: OwnPaymentAccount | undefined,
  onSaved: () => void
) {
  const { refresh, refreshIfGone } = useRefreshPaymentAccounts()
  const form = useForm<PaymentAccountInput, unknown, NewPaymentAccount>({
    resolver: zodResolver(paymentAccountSchema),
    defaultValues: toValues(account),
  })
  const [methodCode, fiatCurrency] = useWatch({
    control: form.control,
    name: ["methodCode", "fiatCurrency"],
  })

  const chooseMethod = (code: string) => {
    form.setValue("methodCode", code)
    form.setValue(
      "details",
      detailsFor(findPaymentMethod(code), form.getValues("details"))
    )
    form.clearErrors()
  }

  const chooseCurrency = (currency: string) => {
    form.setValue("fiatCurrency", currency)
    const methods = paymentMethodsFor(currency)
    const [first] = methods
    if (first && !methods.some(({ code }) => code === methodCode)) {
      chooseMethod(first.code)
    }
  }

  const { mutate, isPending, error } = useMutation({
    mutationFn: (values: NewPaymentAccount) =>
      account
        ? updatePaymentAccount(account.id, values)
        : createPaymentAccount(values),
    onSuccess: async () => {
      toast.success("Account saved")
      await refresh()
      onSaved()
    },
    onError: refreshIfGone,
    // The bank details that were sent are forgotten with the form.
    gcTime: 0,
  })

  return {
    form,
    method: findPaymentMethod(methodCode),
    methods: paymentMethodsFor(fiatCurrency),
    chooseMethod,
    chooseCurrency,
    onSubmit: form.handleSubmit((values) => mutate(values)),
    isSaving: isPending,
    error,
  }
}
