"use client"

import {
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form"
import { Input } from "@/components/ui/input"

interface OfferFieldsProps {
  assetCode: string
  currency: string
}

/** The four numbers of the offer. */
export const OfferFields = ({ assetCode, currency }: OfferFieldsProps) => {
  const fields = [
    {
      name: "price",
      label: "Price",
      hint: `${currency} for 1 ${assetCode}.`,
    },
    {
      name: "totalAmount",
      label: "Total amount",
      hint: `${assetCode} for all the orders together.`,
    },
    {
      name: "minAmount",
      label: "Minimum per order",
      hint: `In ${assetCode}.`,
    },
    {
      name: "maxAmount",
      label: "Maximum per order",
      hint: `In ${assetCode}.`,
    },
  ] as const

  return (
    <div className="grid items-start gap-6 sm:grid-cols-2">
      {fields.map(({ name, label, hint }) => (
        <FormField
          key={name}
          name={name}
          render={({ field }) => (
            <FormItem>
              <FormLabel>{label}</FormLabel>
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
              <FormDescription>{hint}</FormDescription>
              <FormMessage />
            </FormItem>
          )}
        />
      ))}
    </div>
  )
}
