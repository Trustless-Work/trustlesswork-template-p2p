import { Loading03Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

interface ProgressMessageProps {
  title: string
  description: string
}

/** A step that takes seconds and has no layout to show in advance. */
export const ProgressMessage = ({
  title,
  description,
}: ProgressMessageProps) => (
  <div
    role="status"
    className="flex flex-col items-center gap-2 py-8 text-center"
  >
    <HugeiconsIcon
      icon={Loading03Icon}
      aria-hidden
      className="size-6 animate-spin motion-reduce:animate-none"
    />
    <p className="font-medium">{title}</p>
    <p className="text-sm text-muted-foreground">{description}</p>
  </div>
)
