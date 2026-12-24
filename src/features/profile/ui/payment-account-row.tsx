"use client"

import { useEffect, useRef } from "react"

import { Button } from "@/components/ui/button"
import { findPaymentMethod } from "@/domain/payment-method"
import type { PaymentAccountSummary } from "@/lib/schemas/payment-account-list.schema"

import { ArchivePaymentAccount } from "./archive-payment-account"
import { EditPaymentAccount } from "./edit-payment-account"

export type RowPanel = "edit" | "archive"

interface PaymentAccountRowProps {
  account: PaymentAccountSummary
  /** What is open in this row, if anything. */
  panel: RowPanel | null
  /** Something is open in another place of the card. */
  isDisabled: boolean
  onPanelChange: (panel: RowPanel | null) => void
  onGone: () => void
}

export const PaymentAccountRow = ({
  account,
  panel,
  isDisabled,
  onPanelChange,
  onGone,
}: PaymentAccountRowProps) => {
  const { label, methodCode, fiatCurrency, maskedValue } = account
  const editButton = useRef<HTMLButtonElement>(null)
  const archiveButton = useRef<HTMLButtonElement>(null)
  const lastPanel = useRef(panel)
  const close = () => onPanelChange(null)

  // Closing a panel removes the focused button: it goes back to the one that opened it.
  useEffect(() => {
    const closed = panel === null ? lastPanel.current : null
    lastPanel.current = panel
    if (closed === "edit") editButton.current?.focus()
    if (closed === "archive") archiveButton.current?.focus()
  }, [panel])

  return (
    <li className="flex flex-col gap-4 py-5 first:pt-0 last:pb-0">
      {panel === "edit" ? (
        <EditPaymentAccount account={account} onClose={close} />
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-1">
            <p className="font-medium break-words">{label}</p>
            <p className="text-sm text-muted-foreground">
              {findPaymentMethod(methodCode)?.name ?? methodCode} ·{" "}
              {fiatCurrency}
            </p>
            <p className="font-mono text-sm break-all">{maskedValue}</p>
          </div>
          {panel === null && (
            <div className="flex gap-2">
              <Button
                ref={editButton}
                variant="outline"
                size="sm"
                aria-label={`Edit ${label}`}
                onClick={() => onPanelChange("edit")}
                disabled={isDisabled}
              >
                Edit
              </Button>
              <Button
                ref={archiveButton}
                variant="outline"
                size="sm"
                aria-label={`Archive ${label}`}
                onClick={() => onPanelChange("archive")}
                disabled={isDisabled}
              >
                Archive
              </Button>
            </div>
          )}
        </div>
      )}
      {panel === "archive" && (
        <ArchivePaymentAccount
          account={account}
          onClose={close}
          onGone={onGone}
        />
      )}
    </li>
  )
}
