import { JusticeScale01Icon } from "@hugeicons/core-free-icons"
import { notFound } from "next/navigation"

import { PendingSection } from "@/components/shared/pending-section"
import { requirePageSession } from "@/lib/auth/require-page-session"

export default async function ArbiterPage() {
  const { isArbiter } = await requirePageSession()
  if (!isArbiter) notFound()

  return (
    <PendingSection
      title="Disputes"
      icon={JusticeScale01Icon}
      description="The orders waiting for your decision. Feature F-07 builds it."
    />
  )
}
