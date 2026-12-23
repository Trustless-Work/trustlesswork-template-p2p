"use client"

import { useEffect, useRef, useState } from "react"
import { PlusSignIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"

import { usePaymentAccounts } from "../hooks/use-payment-accounts"
import { PaymentAccountForm } from "./payment-account-form"
import { type OpenPanel, PaymentAccountsList } from "./payment-accounts-list"

/** One form or question open at a time, so nobody loses what they typed in another. */
export const PaymentAccountsCard = () => {
  const [isAdding, setIsAdding] = useState(false)
  const [lastOpen, setOpen] = useState<OpenPanel | null>(null)
  const { data: accounts } = usePaymentAccounts()
  // Another tab may archive the account that is open here.
  const isListed = accounts?.some(({ id }) => id === lastOpen?.id)
  const open = isListed ? lastOpen : null
  const title = useRef<HTMLHeadingElement>(null)
  const addButton = useRef<HTMLButtonElement>(null)
  const wasAdding = useRef(false)

  useEffect(() => {
    if (wasAdding.current && !isAdding) addButton.current?.focus()
    wasAdding.current = isAdding
  }, [isAdding])

  return (
    <Card className="gap-6">
      <div className="flex flex-col gap-2">
        <h2 ref={title} tabIndex={-1} className="headline text-lg outline-none">
          Payment accounts
        </h2>
        <p className="text-sm text-muted-foreground">
          Where you receive money when you sell. Stored encrypted; a buyer sees
          the full details only inside an order with you.
        </p>
      </div>
      <PaymentAccountsList
        open={open}
        isAdding={isAdding}
        onOpenChange={setOpen}
        onGone={() => {
          setOpen(null)
          title.current?.focus()
        }}
      />
      {isAdding ? (
        <div className="border-t pt-6">
          <PaymentAccountForm onClose={() => setIsAdding(false)} />
        </div>
      ) : (
        <Button
          ref={addButton}
          variant="dashed"
          className="self-start"
          onClick={() => setIsAdding(true)}
          disabled={open !== null}
        >
          <HugeiconsIcon icon={PlusSignIcon} aria-hidden />
          Add account
        </Button>
      )}
    </Card>
  )
}
