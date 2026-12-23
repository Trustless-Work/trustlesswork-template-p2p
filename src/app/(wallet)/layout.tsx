import { Toaster } from "@/components/ui/sonner"
import { QueryProvider } from "@/providers/query-provider"

export default function WalletLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <QueryProvider>
      {children}
      <Toaster />
    </QueryProvider>
  )
}
