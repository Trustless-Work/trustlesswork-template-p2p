import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

const dotVariants = cva("size-1.5 shrink-0 rounded-full border", {
  variants: {
    dot: {
      primary: "border-primary bg-primary",
      "primary-outline": "border-primary",
      destructive: "border-destructive bg-destructive",
      foreground: "border-foreground bg-foreground",
      muted: "border-muted-foreground bg-muted-foreground",
      "muted-outline": "border-muted-foreground",
    },
  },
})

interface ChipProps extends VariantProps<typeof dotVariants> {
  className?: string
  children: React.ReactNode
}

/** Says a category or a state, never an action. The text carries the meaning, not the dot. */
const Chip = ({ dot, className, children }: ChipProps) => (
  <span
    data-slot="chip"
    className={cn(
      "inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs whitespace-nowrap text-foreground",
      className
    )}
  >
    {dot && <span aria-hidden className={dotVariants({ dot })} />}
    {children}
  </span>
)

export { Chip }
