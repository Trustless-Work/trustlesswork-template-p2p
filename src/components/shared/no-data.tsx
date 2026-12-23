import { InboxIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"

import { Button } from "@/components/ui/button"

interface NoDataProps {
  title: string
  description?: string
  icon?: IconSvgElement
  actionLabel?: string
  onAction?: () => void
}

export const NoData = ({
  title,
  description,
  icon = InboxIcon,
  actionLabel,
  onAction,
}: NoDataProps) => (
  <div className="flex flex-col items-center gap-3 rounded-card border border-dashed px-6 py-16 text-center">
    <HugeiconsIcon
      icon={icon}
      aria-hidden
      className="size-6 text-muted-foreground"
    />
    <p className="font-medium">{title}</p>
    {description && (
      <p className="max-w-md text-sm text-muted-foreground">{description}</p>
    )}
    {actionLabel && onAction && (
      <Button className="mt-2" onClick={onAction}>
        {actionLabel}
      </Button>
    )}
  </div>
)
