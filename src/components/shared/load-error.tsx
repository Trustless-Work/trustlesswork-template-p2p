"use client"

import { Button } from "@/components/ui/button"
import { Notice } from "@/components/ui/notice"

interface LoadErrorProps {
  /** For example `the offers`. */
  what: string
  isRetrying: boolean
  onRetry: () => unknown
}

export const LoadError = ({ what, isRetrying, onRetry }: LoadErrorProps) => (
  <Notice
    variant="error"
    title={`We could not read ${what}`}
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
