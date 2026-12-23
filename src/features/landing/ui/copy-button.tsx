"use client"

import { useEffect, useState } from "react"
import { Alert02Icon, Copy01Icon, Tick02Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { Button } from "@/components/ui/button"

const FEEDBACK_MS = 2000

const feedback = {
  idle: { icon: Copy01Icon, message: "" },
  copied: { icon: Tick02Icon, message: "Copied" },
  failed: { icon: Alert02Icon, message: "Not copied" },
}

interface CopyButtonProps {
  text: string
  /** What is copied, for screen readers. */
  label: string
}

export const CopyButton = ({ text, label }: CopyButtonProps) => {
  const [status, setStatus] = useState<keyof typeof feedback>("idle")

  useEffect(() => {
    if (status === "idle") return
    const timer = setTimeout(() => setStatus("idle"), FEEDBACK_MS)
    return () => clearTimeout(timer)
  }, [status])

  const copy = async () => {
    try {
      // Undefined outside HTTPS and localhost: it throws and is reported too.
      await navigator.clipboard.writeText(text)
      setStatus("copied")
    } catch {
      setStatus("failed")
    }
  }

  const { icon, message } = feedback[status]

  return (
    <div className="flex shrink-0 items-center gap-2">
      <span role="status" className="text-xs text-muted-foreground">
        {message}
      </span>
      <Button
        variant="outline"
        size="icon-sm"
        aria-label={`Copy: ${label}`}
        onClick={copy}
      >
        <HugeiconsIcon icon={icon} aria-hidden />
      </Button>
    </div>
  )
}
