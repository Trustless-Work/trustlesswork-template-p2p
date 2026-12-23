import type { IconSvgElement } from "@hugeicons/react"

import { NoData } from "@/components/shared/no-data"

interface PendingSectionProps {
  title: string
  description: string
  icon: IconSvgElement
}

/** A section that a later feature builds. That feature replaces it. */
export const PendingSection = ({
  title,
  description,
  icon,
}: PendingSectionProps) => (
  <>
    <h1 className="headline text-2xl">{title}</h1>
    <NoData icon={icon} title="Not built yet" description={description} />
  </>
)
