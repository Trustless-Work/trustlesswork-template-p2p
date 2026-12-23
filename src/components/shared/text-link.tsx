import { ArrowUpRight01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { ExternalLink } from "@/components/shared/external-link"

interface TextLinkProps {
  href: string
  children: React.ReactNode
}

/** Neutral on purpose: small text in `primary` lacks contrast in dark theme. */
export const TextLink = ({ href, children }: TextLinkProps) => (
  <ExternalLink
    href={href}
    className="inline-flex items-center gap-1 rounded-sm py-1 text-sm font-medium text-foreground underline decoration-border underline-offset-4 transition-colors hover:decoration-foreground"
  >
    {children}
    <HugeiconsIcon icon={ArrowUpRight01Icon} className="size-4" aria-hidden />
  </ExternalLink>
)
