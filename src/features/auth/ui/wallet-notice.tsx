"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"

import { buttonVariants } from "@/components/ui/button"
import { Notice } from "@/components/ui/notice"
import { withReturnPath } from "@/helpers/return-path.helper"
import { useWallet } from "@/hooks/use-wallet"
import { cn } from "@/lib/utils"

import { RestoreWallet } from "./restore-wallet"

interface WalletNoticeProps {
  /** Ends the session to start again from the sign-in page. */
  onSignInAgain: () => void
}

/** Shown while the session is open but this browser cannot sign. */
export const WalletNotice = ({ onSignInAgain }: WalletNoticeProps) => {
  const { wallet, walletStatus, isLoading } = useWallet()
  const pathname = usePathname()

  if (isLoading || walletStatus.isDeploying) return null
  if (walletStatus.needsDeviceApproval) {
    return <RestoreWallet onSignInAgain={onSignInAgain} />
  }
  if (wallet) return null

  return (
    <Notice
      title="Your wallet is not connected in this browser"
      action={
        <Link
          href={withReturnPath("/login", pathname)}
          className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
        >
          Connect
        </Link>
      }
    >
      You can look around, but you need it to sign.
    </Notice>
  )
}
