import { cn } from "@/lib/utils"

const SECTION_COUNT = 6

interface LandingSectionProps {
  id: string
  number: number
  label: string
  /** The headline without its last word. */
  title: string
  /** Last word of the headline, the only one in the accent color. */
  accent: string
  /** Smaller headline, for a secondary credit. */
  compact?: boolean
  children: React.ReactNode
}

export const LandingSection = ({
  id,
  number,
  label,
  title,
  accent,
  compact = false,
  children,
}: LandingSectionProps) => (
  <section
    aria-labelledby={id}
    className={cn(
      "px-6 md:px-10",
      compact ? "py-10 md:py-14" : "py-12 md:py-20",
      number % 2 === 1 && "bg-muted/50"
    )}
  >
    <div className="mx-auto flex max-w-6xl flex-col gap-6 md:gap-8">
      <div className="flex justify-between gap-4 border-b pb-3 label-mono text-muted-foreground">
        <p>
          {String(number).padStart(2, "0")} · {label}
        </p>
        <p aria-hidden className="shrink-0">
          {number} / {SECTION_COUNT}
        </p>
      </div>
      <h2
        id={id}
        className={cn(
          "headline text-balance",
          compact ? "text-2xl" : "text-2xl md:text-4xl"
        )}
      >
        {title} <span className="text-primary">{accent}</span>
      </h2>
      {children}
    </div>
  </section>
)
