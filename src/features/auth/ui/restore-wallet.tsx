"use client"

import { useMutation } from "@tanstack/react-query"

import { Button } from "@/components/ui/button"
import { Notice } from "@/components/ui/notice"
import { describeWalletError } from "@/helpers/wallet-error.helper"
import { useWallet } from "@/hooks/use-wallet"

interface RestoreWalletProps {
  /** Called when the person chooses to sign in again. */
  onSignInAgain: () => void
}

/** The account exists, but this browser does not hold its key (CV-17). */
export const RestoreWallet = ({ onSignInAgain }: RestoreWalletProps) => {
  const { walletStatus, passkeySupported, approveDeviceWithPasskey } =
    useWallet()
  const restore = useMutation({ mutationFn: approveDeviceWithPasskey })
  const canUsePasskey = walletStatus.hasPasskey && passkeySupported

  return (
    <div className="flex flex-col gap-4">
      <Notice title="Restore your wallet in this browser">
        Your wallet is safe, but its key is not here, so you cannot sign yet.
        Sign in again to bring it back
        {canUsePasskey && ", or use the passkey you added"}. If that does not
        work, open the app in the browser where you created it.
      </Notice>
      {restore.isError && (
        <Notice
          variant="error"
          title={describeWalletError(restore.error).title}
        >
          {describeWalletError(restore.error).description}
        </Notice>
      )}
      <Button onClick={onSignInAgain} disabled={restore.isPending}>
        Sign in again
      </Button>
      {canUsePasskey && (
        <Button
          variant="outline"
          onClick={() => restore.mutate()}
          disabled={restore.isPending}
        >
          {restore.isPending ? "Waiting for your passkey…" : "Use my passkey"}
        </Button>
      )}
    </div>
  )
}
