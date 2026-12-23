"use client"

import Link from "next/link"

import { Logo } from "@/components/shared/logo"
import { cn } from "@/lib/utils"
import type { EscrowAsset } from "@/types"

import { useAppSession } from "../hooks/use-app-session"
import { SignOutContext } from "../hooks/use-sign-out"
import { AccountMenu } from "../ui/account-menu"
import { AppNavigation } from "../ui/app-navigation"
import { WalletGate } from "../ui/wallet-gate"
import { WalletNotice } from "../ui/wallet-notice"

interface AppShellViewProps {
  address: string
  /** The sections need a ready wallet; without them, only the account menu is shown. */
  sections?: { isArbiter: boolean; asset: EscrowAsset }
  children: React.ReactNode
}

export const AppShellView = ({
  address,
  sections,
  children,
}: AppShellViewProps) => {
  const { signOut, isSigningOut } = useAppSession(address)

  return (
    <div className="flex min-h-svh flex-col bg-background">
      <a
        href="#content"
        className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:m-2 focus:rounded-control focus:border focus:bg-popover focus:px-4 focus:py-2"
      >
        Skip to content
      </a>
      <header className="border-b">
        <p className="bg-muted px-4 py-1.5 text-center label-mono">
          Testnet · No real money
        </p>
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-4 px-4 sm:px-6">
          <Link href="/" className="shrink-0">
            <Logo className="h-8" />
          </Link>
          {sections && <AppNavigation isArbiter={sections.isArbiter} />}
          <div className="ms-auto">
            <AccountMenu
              address={address}
              onSignOut={signOut}
              isSigningOut={isSigningOut}
            />
          </div>
        </div>
      </header>
      <main
        id="content"
        tabIndex={-1}
        className={cn(
          "mx-auto flex w-full flex-1 flex-col gap-6 px-4 py-8 outline-none sm:px-6 sm:py-10",
          sections ? "max-w-6xl" : "max-w-2xl"
        )}
      >
        <WalletNotice onSignInAgain={signOut} />
        {sections ? (
          <WalletGate address={address} asset={sections.asset}>
            <SignOutContext value={{ signOut, isSigningOut }}>
              {children}
            </SignOutContext>
          </WalletGate>
        ) : (
          children
        )}
      </main>
    </div>
  )
}
