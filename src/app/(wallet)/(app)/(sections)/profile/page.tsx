import { UserIcon } from "@hugeicons/core-free-icons"

import { PendingSection } from "@/components/shared/pending-section"

export default function ProfilePage() {
  return (
    <PendingSection
      title="Profile"
      icon={UserIcon}
      description="Your name and the accounts where you are paid. Feature F-11 builds it."
    />
  )
}
