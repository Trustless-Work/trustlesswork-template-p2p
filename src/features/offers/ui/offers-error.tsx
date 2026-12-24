"use client"

import { Button } from "@/components/ui/button"
import { Notice } from "@/components/ui/notice"

interface OffersErrorProps {
  isRetrying: boolean
  onRetry: () => unknown
}

export const OffersError = ({ isRetrying, onRetry }: OffersErrorProps) => (
  <Notice
    variant="error"
    title="We could not read the offers"
    action={
      <Button
        variant="outline"
        size="sm"
        onClick={() => onRetry()}
        disabled={isRetrying}
      >
        {isRetrying ? "Trying…" : "Try again"}
      </Button>
    }
  >
    Check your connection.
  </Notice>
)
