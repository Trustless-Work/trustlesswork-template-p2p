"use client"

import { createContext, use } from "react"

interface SignOut {
  readonly signOut: () => void
  readonly isSigningOut: boolean
}

/** The shell owns the session of the page: whatever is inside uses its sign-out. */
export const SignOutContext = createContext<SignOut | null>(null)

export function useSignOut(): SignOut {
  const value = use(SignOutContext)
  if (!value) throw new Error("useSignOut needs the app shell around it")
  return value
}
