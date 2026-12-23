import { AppShellView } from "@/features/auth/views/app-shell-view"
import { OnboardingView } from "@/features/auth/views/onboarding-view"
import { toReturnPath } from "@/helpers/return-path.helper"
import { requirePageSession } from "@/lib/auth/require-page-session"
import { serverEnv } from "@/lib/env/server"

export default async function OnboardingPage({
  searchParams,
}: PageProps<"/onboarding">) {
  const { walletAddress } = await requirePageSession()
  const { next } = await searchParams

  return (
    <AppShellView address={walletAddress}>
      <OnboardingView
        address={walletAddress}
        asset={serverEnv.escrow.asset}
        next={toReturnPath(next)}
      />
    </AppShellView>
  )
}
