import type { Metadata } from "next"

import { Toaster } from "@/components/ui/sonner"
import { QueryProvider } from "@/providers/query-provider"
import { WalletProvider } from "@/providers/wallet-provider"

export const metadata: Metadata = {
  robots: { index: false, follow: false },
}

export default function WalletLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <QueryProvider>
      <WalletProvider>{children}</WalletProvider>
      <Toaster />
    </QueryProvider>
  )
}
