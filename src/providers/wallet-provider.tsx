"use client"

import type { ReactNode } from "react"
import { CavosProvider, type CavosConfig } from "@cavos/kit/react"

import { clientEnv } from "@/lib/env"

const { appId, appSalt, environment } = clientEnv.cavos

// Without `modal` the kit shows no screen of its own: /login and /signup are ours.
const config: CavosConfig = {
  appId,
  appSalt,
  environment,
  chain: "stellar",
  network: clientEnv.stellar.network,
  deviceApproval: "enclave",
  socialRecovery: true,
  vault: true,
}

interface WalletProviderProps {
  children: ReactNode
}

export const WalletProvider = ({ children }: WalletProviderProps) => (
  <CavosProvider config={config}>{children}</CavosProvider>
)
