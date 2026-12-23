"use client"

import { GithubIcon, GoogleIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { Button } from "@/components/ui/button"

import type { SocialProvider } from "../hooks/use-sign-in"

const PROVIDERS = [
  { id: "github", name: "GitHub", icon: GithubIcon },
  { id: "google", name: "Google", icon: GoogleIcon },
] as const

interface SocialSignInProps {
  /** The one being opened. */
  pending: SocialProvider | null
  isDisabled: boolean
  onContinue: (provider: SocialProvider) => void
}

export const SocialSignIn = ({
  pending,
  isDisabled,
  onContinue,
}: SocialSignInProps) => (
  <div className="grid gap-4 sm:grid-cols-2">
    {PROVIDERS.map(({ id, name, icon }) => (
      <Button
        key={id}
        variant="outline"
        disabled={isDisabled || pending !== null}
        onClick={() => onContinue(id)}
      >
        <HugeiconsIcon icon={icon} aria-hidden />
        {pending === id ? `Opening ${name}…` : `Continue with ${name}`}
      </Button>
    ))}
  </div>
)
