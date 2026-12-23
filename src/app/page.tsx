import type { Metadata } from "next"

import { LandingView } from "@/features/landing/views/landing-view"

export const metadata: Metadata = {
  // Here and not in the root layout: every other page would inherit it.
  alternates: { canonical: "/" },
}

export default function Page() {
  return <LandingView />
}
