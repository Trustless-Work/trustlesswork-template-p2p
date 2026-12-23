import { SignOutView } from "@/features/auth/views/sign-out-view"
import { ProfileView } from "@/features/profile/views/profile-view"
import { requirePageSession } from "@/lib/auth/require-page-session"
import { serverEnv } from "@/lib/env/server"

export default async function ProfilePage() {
  const { walletAddress, displayName } = await requirePageSession()

  return (
    <ProfileView
      address={walletAddress}
      displayName={displayName}
      asset={serverEnv.escrow.asset}
      signOut={<SignOutView />}
    />
  )
}
