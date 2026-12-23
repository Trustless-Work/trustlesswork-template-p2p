import type { Metadata } from "next"
import { Archivo, IBM_Plex_Mono } from "next/font/google"

import "./globals.css"
import { ThemeProvider } from "@/providers/theme-provider"
import { clientEnv } from "@/lib/env"
import { cn } from "@/lib/utils";

const title = "Trustless Work P2P Template"
const description =
  "A Next.js template for a P2P exchange: the seller's USDC waits in a Trustless Work escrow while the buyer pays directly. Testnet only."

export const metadata: Metadata = {
  metadataBase: new URL(clientEnv.app.url),
  title,
  description,
  icons: { icon: "/icon.png" },
  openGraph: { type: "website", siteName: title, title, description },
  twitter: { card: "summary_large_image" },
}

const fontSans = Archivo({
  subsets: ["latin"],
  axes: ["wdth"],
  variable: "--font-sans",
})

const fontMono = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["400", "500"],
  variable: "--font-mono",
})

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={cn("antialiased", "font-sans", fontSans.variable, fontMono.variable)}
    >
      <body>
        <ThemeProvider>{children}</ThemeProvider>
      </body>
    </html>
  )
}
