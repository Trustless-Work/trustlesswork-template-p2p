import { AppShellView } from "@/features/auth/views/app-shell-view"
import { requirePageSession } from "@/lib/auth/require-page-session"
import { serverEnv } from "@/lib/env/server"

/** Navigation, and a wallet that can trade. */
export default async function SectionsLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const { walletAddress, isArbiter } = await requirePageSession()

  return (
    <AppShellView
      address={walletAddress}
      sections={{ isArbiter, asset: serverEnv.escrow.asset }}
    >
      {children}
    </AppShellView>
  )
}
