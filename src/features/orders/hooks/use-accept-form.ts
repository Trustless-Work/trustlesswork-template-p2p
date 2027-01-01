"use client"

import { useMemo, useState } from "react"
import { zodResolver } from "@hookform/resolvers/zod"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { useRouter } from "next/navigation"
import { useForm, useWatch } from "react-hook-form"
import { toast } from "sonner"

import type { FeePercents } from "@/domain/money"
import { paymentAccountsOptions } from "@/hooks/use-payment-accounts"
import { HttpError } from "@/lib/http"

import {
  type AcceptedForm,
  acceptFormSchema,
  type AcceptFormValues,
} from "../schemas/accept-form.schema"
import { createOrder } from "../services/orders.service"
import { buyerPauseKey } from "./use-buyer-pause"
import {
  type AmountUnit,
  type OfferToAccept,
  planOrder,
} from "../utils/plan-order"

export function useAcceptForm(offer: OfferToAccept, fees: FeePercents) {
  const router = useRouter()
  const queryClient = useQueryClient()
  const schema = useMemo(() => acceptFormSchema(offer, fees), [offer, fees])
  // One per dialog: confirming again after a lost answer does not create another order.
  const [idempotencyKey] = useState(() => crypto.randomUUID())
  const [onlyMethod, ...otherMethods] = offer.methodCodes

  const form = useForm<AcceptFormValues, unknown, AcceptedForm>({
    resolver: zodResolver(schema),
    defaultValues: {
      unit: "asset",
      amount: "",
      methodCode: otherMethods.length === 0 ? (onlyMethod ?? "") : "",
      accountId: null,
    },
  })
  const { control, setValue, clearErrors } = form
  const values = useWatch({ control }) as AcceptFormValues
  const result = planOrder(
    offer,
    { unit: values.unit, text: values.amount },
    fees
  )

  const { mutate, isPending, isSuccess, error } = useMutation({
    mutationFn: ({ plan, methodCode, accountId }: AcceptedForm) =>
      createOrder(offer.id, {
        idempotencyKey,
        assetAmount: plan.assetAmount,
        paymentMethodCode: methodCode,
        paymentAccountId: accountId,
        platformFeePercent: fees.platformFeePercent,
      }),
    onSuccess: (id) => {
      toast.success("Order created")
      router.push(`/orders/${id}`)
    },
    onError: async (failure) => {
      if (
        failure instanceof HttpError &&
        failure.code === "PAYMENT_ACCOUNT_UNAVAILABLE"
      ) {
        setValue("accountId", null)
        await queryClient.invalidateQueries(paymentAccountsOptions)
      }
      // The pause's end time comes with the user: the dialog shows it in place of the form.
      if (failure instanceof HttpError && failure.code === "BUYER_PAUSED") {
        await queryClient.invalidateQueries({ queryKey: buyerPauseKey })
      }
    },
  })

  return {
    form,
    values,
    plan: "plan" in result ? result.plan : null,
    chooseUnit: (unit: AmountUnit) => {
      setValue("unit", unit)
      // The same figure in another currency would be another order.
      setValue("amount", "")
      clearErrors("amount")
    },
    chooseMethod: (methodCode: string) => {
      setValue("methodCode", methodCode)
      clearErrors("methodCode")
    },
    chooseAccount: (accountId: string, methodCode: string) => {
      setValue("accountId", accountId)
      setValue("methodCode", methodCode)
      clearErrors("accountId")
    },
    onSubmit: form.handleSubmit((accepted) => mutate(accepted)),
    // Also while the page of the order opens.
    isCreating: isPending || isSuccess,
    error,
  }
}
