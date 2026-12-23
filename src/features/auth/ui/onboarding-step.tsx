import {
  CheckmarkCircle02Icon,
  CircleIcon,
  Loading03Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { Notice } from "@/components/ui/notice"
import { describeWalletError } from "@/helpers/wallet-error.helper"
import { cn } from "@/lib/utils"

const STATES = {
  todo: { icon: CircleIcon, label: "To do" },
  running: { icon: Loading03Icon, label: "In progress" },
  done: { icon: CheckmarkCircle02Icon, label: "Done" },
}

interface OnboardingStepProps {
  title: string
  description: string
  state: keyof typeof STATES
  isOptional?: boolean
  error?: unknown
  /** What to do, or the proof that it is done. */
  children?: React.ReactNode
}

export const OnboardingStep = ({
  title,
  description,
  state,
  isOptional = false,
  error,
  children,
}: OnboardingStepProps) => {
  const { icon, label } = STATES[state]
  const failure = error ? describeWalletError(error) : null

  return (
    <li className="flex gap-4 py-5 first:pt-0 last:pb-0">
      <HugeiconsIcon
        icon={icon}
        aria-hidden
        className={cn(
          "mt-0.5 size-5 shrink-0 text-muted-foreground",
          state === "running" && "animate-spin motion-reduce:animate-none",
          state === "done" && "text-foreground"
        )}
      />
      <div className="flex min-w-0 flex-1 flex-col items-start gap-3">
        <div className="flex flex-col gap-1">
          <h2 className="font-medium">
            {title}
            {isOptional && (
              <span className="ms-2 label-mono text-muted-foreground">
                Optional
              </span>
            )}
          </h2>
          <p role="status" className="sr-only">
            {label}
          </p>
          <p className="text-sm text-muted-foreground">{description}</p>
        </div>
        {failure && (
          <Notice variant="error" title={failure.title} className="w-full">
            {failure.description}
          </Notice>
        )}
        {children}
      </div>
    </li>
  )
}
