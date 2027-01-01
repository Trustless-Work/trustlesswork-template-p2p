import { Alert02Icon, InformationCircleIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { cn } from "@/lib/utils"

interface NoticeProps {
  variant?: "info" | "error"
  title: string
  children?: React.ReactNode
  /** One button or link. */
  action?: React.ReactNode
  /** False for a notice that a live region elsewhere already announces once. */
  live?: boolean
  className?: string
}

const Notice = ({
  variant = "info",
  title,
  children,
  action,
  live = true,
  className,
}: NoticeProps) => {
  const isError = variant === "error"

  return (
    <div
      data-slot="notice"
      role={live ? (isError ? "alert" : "status") : undefined}
      className={cn(
        "flex items-start gap-3 rounded-control border bg-card p-4 text-sm text-card-foreground",
        className
      )}
    >
      <HugeiconsIcon
        icon={isError ? Alert02Icon : InformationCircleIcon}
        aria-hidden
        className={cn("mt-0.5 size-4 shrink-0", isError && "text-destructive")}
      />
      <div className="flex min-w-0 flex-1 flex-col items-start gap-1">
        <p className={cn("font-medium", isError && "text-destructive")}>
          {title}
        </p>
        {children && <div className="text-muted-foreground">{children}</div>}
        {action && <div className="mt-2">{action}</div>}
      </div>
    </div>
  )
}

export { Notice }
