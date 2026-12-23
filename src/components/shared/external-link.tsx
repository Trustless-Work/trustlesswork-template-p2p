import Link from "next/link"

import { cn } from "@/lib/utils"

type ExternalLinkProps = Omit<
  React.ComponentProps<typeof Link>,
  "href" | "target" | "rel"
> & { href: string }

export const ExternalLink = ({
  className,
  children,
  ...props
}: ExternalLinkProps) => (
  <Link
    {...props}
    target="_blank"
    rel="noopener noreferrer"
    className={cn(
      "outline-none focus-visible:ring-1 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background",
      className
    )}
  >
    {children}
    <span className="sr-only"> (opens in a new tab)</span>
  </Link>
)
