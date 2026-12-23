import { Invoice01Icon } from "@hugeicons/core-free-icons"

import { PendingSection } from "@/components/shared/pending-section"

export default function OrdersPage() {
  return (
    <PendingSection
      title="Orders"
      icon={Invoice01Icon}
      description="Your trades, from the deposit to the release. Feature F-03 builds it."
    />
  )
}
