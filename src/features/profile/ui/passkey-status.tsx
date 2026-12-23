"use client"

import { useMutation } from "@tanstack/react-query"

import { Button } from "@/components/ui/button"
import { Notice } from "@/components/ui/notice"
import { describeWalletError } from "@/helpers/wallet-error.helper"
import { useWallet } from "@/hooks/use-wallet"

function describe({
  wallet,
  walletStatus,
  isLoading,
  passkeySupported,
}: ReturnType<typeof useWallet>): { text: string; canAdd: boolean } {
  if (isLoading || walletStatus.isDeploying) {
    return { text: "Checking your wallet…", canAdd: false }
  }
  if (!wallet || walletStatus.needsDeviceApproval) {
    return {
      text: "Connect your wallet in this browser to see it.",
      canAdd: false,
    }
  }
  if (walletStatus.hasPasskey) {
    return {
      text: "Added. It brings your wallet back on a new device.",
      canAdd: false,
    }
  }
  return passkeySupported
    ? {
        text: "Not added. It is a second way back to your wallet from a new device.",
        canAdd: true,
      }
    : {
        text: "Not added, and this browser does not support passkeys.",
        canAdd: false,
      }
}

export const PasskeyStatus = () => {
  const wallet = useWallet()
  const addPasskey = useMutation({ mutationFn: wallet.enrollPasskeyDefault })
  const { text, canAdd } = describe(wallet)
  const failure = addPasskey.error && describeWalletError(addPasskey.error)

  return (
    <div className="flex flex-col items-start gap-3 border-t pt-4">
      <div className="flex flex-col gap-1">
        <h3 className="font-medium">Passkey</h3>
        <p role="status" className="text-sm text-muted-foreground">
          {text}
        </p>
      </div>
      {failure && (
        <Notice variant="error" title={failure.title} className="w-full">
          {failure.description}
        </Notice>
      )}
      {canAdd && (
        <Button
          variant="outline"
          onClick={() => addPasskey.mutate()}
          disabled={addPasskey.isPending}
        >
          {addPasskey.isPending ? "Adding…" : "Add a passkey"}
        </Button>
      )}
    </div>
  )
}
