"use client"

import { useCavos } from "@cavos/kit/react"

/** The Cavos session of this browser, with the wallet typed as the Stellar one. */
export function useWallet() {
  const cavos = useCavos()

  return {
    ...cavos,
    wallet: cavos.wallet?.chain === "stellar" ? cavos.wallet : null,
  }
}

export type StellarWallet = NonNullable<ReturnType<typeof useWallet>["wallet"]>
