"use client"

import { useEffect } from "react"
import { useForm, useWatch } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { useRouter } from "next/navigation"
import { toast } from "sonner"

import type { OfferConditions, OfferDirection } from "@/domain/offer"
import { paymentAccountsOptions } from "@/hooks/use-payment-accounts"
import { HttpError } from "@/lib/http"
import { type OfferFormValues, offerSchema } from "@/lib/schemas/offer.schema"

import { publishOffer } from "../services/offers.service"
import { offerKeys } from "./use-offers"

const EMPTY: OfferFormValues = {
  direction: "SELL",
  fiatCurrency: "EUR",
  price: "",
  minAmount: "",
  maxAmount: "",
  totalAmount: "",
  paymentWindowMinutes: 30,
  paymentMethods: [],
}

export function useOfferForm() {
  const router = useRouter()
  const queryClient = useQueryClient()
  const form = useForm<OfferFormValues, unknown, OfferConditions>({
    resolver: zodResolver(offerSchema),
    defaultValues: EMPTY,
  })
  const { control, setValue, trigger } = form
  const values = useWatch({ control }) as OfferFormValues
  const { isSubmitted } = form.formState

  // One field can fix the problem of another: the minimum, the maximum and the total depend on each other.
  useEffect(() => {
    if (isSubmitted) void trigger()
  }, [values, isSubmitted, trigger])

  const { mutate, isPending, isSuccess, error } = useMutation({
    mutationFn: publishOffer,
    onSuccess: async () => {
      toast.success("Offer published")
      await queryClient.invalidateQueries({ queryKey: offerKeys.all })
      router.push("/offers")
    },
    onError: async (failure) => {
      if (
        failure instanceof HttpError &&
        failure.code === "PAYMENT_ACCOUNT_UNAVAILABLE"
      ) {
        setValue("paymentMethods", [])
        await queryClient.invalidateQueries(paymentAccountsOptions)
      }
    },
  })

  return {
    form,
    values,
    // Methods and accounts depend on both choices.
    chooseDirection: (direction: OfferDirection) => {
      setValue("direction", direction)
      setValue("paymentMethods", [])
    },
    chooseCurrency: (currency: string) => {
      setValue("fiatCurrency", currency)
      setValue("paymentMethods", [])
    },
    onSubmit: form.handleSubmit((offer) => mutate(offer)),
    // Also while the next page opens, so that nobody publishes twice.
    isPublishing: isPending || isSuccess,
    error,
  }
}
