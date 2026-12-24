"use client"

import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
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
import { shortenAddress } from "@/helpers/stellar.helper"

import { useDisplayNameForm } from "../hooks/use-display-name-form"
import { describeRequestError } from "../utils/describe-request-error"

interface DisplayNameCardProps {
  address: string
  displayName: string | null
}

export const DisplayNameCard = ({
  address,
  displayName,
}: DisplayNameCardProps) => {
  const { form, savedName, onSubmit, isSaving, error } =
    useDisplayNameForm(displayName)
  const failure = error && describeRequestError(error)

  return (
    <Card>
      <h2 className="headline text-lg">Your name</h2>
      <p className="font-medium break-words">
        {savedName ?? (
          <span className="font-mono">{shortenAddress(address)}</span>
        )}
      </p>
      {failure && (
        <Notice variant="error" title={failure.title}>
          {failure.description}
        </Notice>
      )}
      <Form {...form}>
        <form
          noValidate
          className="flex flex-col items-start gap-4"
          onSubmit={onSubmit}
        >
          <FormField
            control={form.control}
            name="displayName"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Display name</FormLabel>
                <FormControl>
                  <Input
                    autoComplete="nickname"
                    placeholder="e.g. Alex"
                    {...field}
                    value={field.value ?? ""}
                  />
                </FormControl>
                <FormDescription>
                  Optional. Without a name, your short address is shown.
                </FormDescription>
                <FormMessage />
              </FormItem>
            )}
          />
          <Button type="submit" variant="secondary" disabled={isSaving}>
            {isSaving ? "Saving…" : "Save name"}
          </Button>
        </form>
      </Form>
    </Card>
  )
}
