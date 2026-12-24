import {
  Alert02Icon,
  CheckmarkCircle02Icon,
  CircleIcon,
  Loading03Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { cn } from "@/lib/utils"

/** §5.10: the state is an icon and a word for screen readers, never the color alone. */
const STATES = {
  todo: { icon: CircleIcon, label: "To do" },
  current: { icon: CircleIcon, label: "Your turn" },
  running: { icon: Loading03Icon, label: "In progress" },
  failed: { icon: Alert02Icon, label: "Stopped" },
  done: { icon: CheckmarkCircle02Icon, label: "Done" },
}
export type StepState = keyof typeof STATES

interface DepositStepProps {
  number: number
  title: string
  description: string
  state: StepState
  /** What is happening now in this step, announced. */
  phase?: string
  /** Its action, messages, or the proof that it is done. */
  children?: React.ReactNode
}

export const DepositStep = ({
  number,
  title,
  description,
  state,
  phase,
  children,
}: DepositStepProps) => {
  const { icon, label } = STATES[state]
  const isActive =
    state === "current" || state === "running" || state === "failed"

  return (
    <li
      aria-current={isActive ? "step" : undefined}
      className="flex gap-4 py-5 first:pt-0 last:pb-0"
    >
      <HugeiconsIcon
        icon={icon}
        aria-hidden
        className={cn(
          "mt-0.5 size-5 shrink-0 text-muted-foreground",
          state === "running" && "animate-spin motion-reduce:animate-none",
          (state === "done" || state === "current") && "text-foreground",
          state === "failed" && "text-destructive"
        )}
      />
      <div className="flex min-w-0 flex-1 flex-col items-start gap-3">
        <div className="flex flex-col gap-1">
          <h3 className="font-medium">
            <span className="me-2 font-mono text-xs text-muted-foreground">
              {number}
            </span>
            {title}
            <span className="sr-only">, {label}</span>
          </h3>
          <p className="text-sm text-muted-foreground">{description}</p>
        </div>
        {phase && (
          <p role="status" className="text-sm font-medium">
            {phase}
          </p>
        )}
        {children}
      </div>
    </li>
  )
}
