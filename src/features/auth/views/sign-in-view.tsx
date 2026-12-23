"use client"

import Link from "next/link"

import { ExternalLink } from "@/components/shared/external-link"
import { Logo } from "@/components/shared/logo"
import { Button } from "@/components/ui/button"
import { FieldDescription, FieldSeparator } from "@/components/ui/field"
import { Notice } from "@/components/ui/notice"
import { withReturnPath } from "@/helpers/return-path.helper"
import { useWallet } from "@/hooks/use-wallet"

import { useSignIn } from "../hooks/use-sign-in"
import type { EscrowAsset } from "../types/wallet-readiness"
import { EmailSignIn } from "../ui/email-sign-in"
import { ProgressMessage } from "../ui/progress-message"
import { RestoreWallet } from "../ui/restore-wallet"
import { SocialSignIn } from "../ui/social-sign-in"
import { describeWalletError } from "../utils/wallet-error"

const TERMS_URL = "https://cavos.xyz/user-terms"
const PRIVACY_URL = "https://cavos.xyz/user-privacy"

const COPY = {
  login: {
    question: "Don't have an account?",
    link: { path: "/signup", label: "Sign up" },
    hint: "Use the method you signed up with: each one has its own wallet.",
  },
  signup: {
    question: "Already have an account?",
    link: { path: "/login", label: "Sign in" },
    hint: "We create a wallet for you. If you already have one, you go back to it.",
  },
}

interface SignInViewProps {
  mode: keyof typeof COPY
  next: string
  asset: EscrowAsset
  /** Why the person is here, when they did not choose to come. */
  arrival?: "session_expired" | "cancelled"
}

export const SignInView = ({ mode, next, asset, arrival }: SignInViewProps) => {
  const { logout } = useWallet()
  const signIn = useSignIn({ next, asset })
  const { question, link, hint } = COPY[mode]
  const failure = signIn.error ? describeWalletError(signIn.error) : null

  return (
    <div className="flex w-full max-w-sm flex-col gap-6">
      <div className="flex flex-col items-center gap-2 text-center">
        <Link href="/">
          <Logo className="h-20" />
        </Link>
        <h1 className="headline text-2xl">Welcome to Trustless Work</h1>
        <FieldDescription>
          {question}{" "}
          <Link href={withReturnPath(link.path, next)}>{link.label}</Link>
        </FieldDescription>
      </div>

      {failure && (
        <Notice variant="error" title={failure.title}>
          {failure.description}
        </Notice>
      )}
      {!failure && signIn.stage === "choose" && arrival && (
        <Notice
          title={
            arrival === "cancelled" ? "You cancelled" : "Your session ended"
          }
        >
          {arrival === "cancelled"
            ? "Nothing changed. Try again when you are ready."
            : "Sign in again to continue where you were."}
        </Notice>
      )}

      {signIn.stage === "unconfigured" && (
        <Notice title="Sign-in is not configured">
          Add the App ID of your Cavos app to <code>.env</code> and restart. The
          steps are in <code>docs/guides/setup.md</code>.
        </Notice>
      )}
      {signIn.stage === "connecting" && (
        <ProgressMessage
          title="Connecting your wallet"
          description="This can take a few seconds."
        />
      )}
      {signIn.stage === "opening" && (
        <ProgressMessage
          title="Opening your session"
          description="Your wallet proves that it is yours. This moves no funds."
        />
      )}
      {signIn.stage === "failed" && (
        <Button onClick={signIn.retry}>Try again</Button>
      )}
      {signIn.stage === "restore" && <RestoreWallet onSignInAgain={logout} />}
      {signIn.stage === "choose" && (
        <>
          <EmailSignIn isDisabled={signIn.isChecking} />
          <FieldSeparator>Or</FieldSeparator>
          <SocialSignIn
            pending={signIn.provider}
            isDisabled={signIn.isChecking}
            onContinue={signIn.continueWith}
          />
          <FieldDescription className="text-center">{hint}</FieldDescription>
          <FieldDescription className="text-center">
            Cavos keeps your wallet. By continuing you accept its{" "}
            <ExternalLink href={TERMS_URL}>terms</ExternalLink> and{" "}
            <ExternalLink href={PRIVACY_URL}>privacy policy</ExternalLink>.
          </FieldDescription>
        </>
      )}
    </div>
  )
}
