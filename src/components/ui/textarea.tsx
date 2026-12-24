import * as React from "react"
import { cn } from "cn"

/** The input of §5.2 for longer text: same surface, border, focus and placeholder. */
function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        "min-h-24 w-full min-w-0 rounded-control border border-input bg-field px-4 py-3 text-base transition-colors outline-none placeholder:text-muted-foreground hover:border-foreground/30 focus-visible:border-primary focus-visible:bg-raised focus-visible:ring-3 focus-visible:ring-primary/30 disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 md:text-sm dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40",
        className
      )}
      {...props}
    />
  )
}

export { Textarea }
