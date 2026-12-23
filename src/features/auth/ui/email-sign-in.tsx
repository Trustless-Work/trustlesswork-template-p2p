"use client"

import { useForm } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"

import { Button } from "@/components/ui/button"
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form"
import { Input } from "@/components/ui/input"
import { Notice } from "@/components/ui/notice"
import { describeWalletError } from "@/helpers/wallet-error.helper"

import { useEmailCode } from "../hooks/use-email-code"
import { emailSchema, type EmailValues } from "../schemas/email-sign-in.schema"
import { EmailCodeForm } from "./email-code-form"

interface EmailSignInProps {
  isDisabled: boolean
}

export const EmailSignIn = ({ isDisabled }: EmailSignInProps) => {
  const emailCode = useEmailCode()
  const form = useForm<EmailValues>({
    resolver: zodResolver(emailSchema),
    defaultValues: { email: "" },
  })
  const failure = emailCode.error && describeWalletError(emailCode.error)

  return (
    <div className="flex flex-col gap-4">
      {failure && (
        <Notice variant="error" title={failure.title}>
          {failure.description}
        </Notice>
      )}
      {emailCode.email ? (
        <EmailCodeForm {...emailCode} email={emailCode.email} />
      ) : (
        <Form {...form}>
          <form
            noValidate
            className="flex flex-col gap-4"
            onSubmit={form.handleSubmit(({ email }) =>
              emailCode.sendCode(email)
            )}
          >
            <FormField
              control={form.control}
              name="email"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Email</FormLabel>
                  <FormControl>
                    <Input
                      type="email"
                      autoComplete="email"
                      spellCheck={false}
                      placeholder="m@example.com"
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <Button type="submit" disabled={isDisabled || emailCode.isSending}>
              {emailCode.isSending ? "Sending the code…" : "Email me a code"}
            </Button>
          </form>
        </Form>
      )}
    </div>
  )
}
