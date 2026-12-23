"use client"

import { Logout01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { Button } from "@/components/ui/button"

import { useSignOut } from "../hooks/use-sign-out"

export const SignOutView = () => {
  const { signOut, isSigningOut } = useSignOut()

  return (
    <Button
      variant="outline"
      className="self-start"
      onClick={signOut}
      disabled={isSigningOut}
    >
      <HugeiconsIcon icon={Logout01Icon} aria-hidden />
      {isSigningOut ? "Signing out…" : "Sign out"}
    </Button>
  )
}
