"use client"

import { useForm } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"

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

import type { useEmailCode } from "../hooks/use-email-code"
import { codeSchema, type CodeValues } from "../schemas/email-sign-in.schema"

type EmailCodeFormProps = Omit<
  ReturnType<typeof useEmailCode>,
  "email" | "error"
> & { email: string }

export const EmailCodeForm = ({
  email,
  sendCode,
  isSending,
  verifyCode,
  isVerifying,
  secondsLeft,
  attemptsLeft,
  changeEmail,
}: EmailCodeFormProps) => {
  const form = useForm<CodeValues>({
    resolver: zodResolver(codeSchema),
    defaultValues: { code: "" },
  })
  const isBusy = isSending || isVerifying
  const canTry = attemptsLeft > 0

  return (
    <Form {...form}>
      <form
        noValidate
        className="flex flex-col gap-4"
        onSubmit={form.handleSubmit(({ code }) => verifyCode(code))}
      >
        <FormField
          control={form.control}
          name="code"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Code</FormLabel>
              <FormControl>
                <Input
                  autoFocus
                  autoComplete="one-time-code"
                  placeholder="Code from the email"
                  autoCapitalize="none"
                  spellCheck={false}
                  className="font-mono"
                  {...field}
                />
              </FormControl>
              <FormDescription>
                {canTry
                  ? `Sent to ${email}. It lasts 5 minutes. Attempts left: ${attemptsLeft}.`
                  : "No attempts left. Ask for a new code."}
              </FormDescription>
              <FormMessage />
            </FormItem>
          )}
        />
        <Button type="submit" disabled={isBusy || !canTry}>
          {isVerifying ? "Checking the code…" : "Continue"}
        </Button>
        <div className="flex flex-wrap justify-between gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={isBusy || secondsLeft > 0}
            onClick={() => {
              form.reset()
              sendCode(email)
            }}
          >
            {secondsLeft > 0 ? `New code in ${secondsLeft} s` : "New code"}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={isBusy}
            onClick={changeEmail}
          >
            Change email
          </Button>
        </div>
      </form>
    </Form>
  )
}
