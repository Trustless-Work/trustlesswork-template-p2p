"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { useRouter } from "next/navigation"
import { toast } from "sonner"

import { withReturnPath } from "@/helpers/return-path.helper"
import { useWallet } from "@/hooks/use-wallet"
import { onUnauthorized } from "@/lib/http"

import { closeSession } from "../services/session.service"

function currentPath(): string {
  return window.location.pathname + window.location.search
}

/** Keeps the server session and the wallet of this browser together. */
export function useAppSession(sessionAddress: string) {
  const router = useRouter()
  const queryClient = useQueryClient()
  const { wallet, isLoading, logout } = useWallet()
  const isLeaving = useRef(false)
  const [isSigningOut, setIsSigningOut] = useState(false)

  const leave = useCallback(
    (path: string) => {
      isLeaving.current = true
      queryClient.clear()
      router.replace(path)
    },
    [queryClient, router]
  )

  useEffect(
    () =>
      onUnauthorized(() => {
        // A request cut by an intentional sign-out is not an expired session.
        if (isLeaving.current) return
        const path = withReturnPath("/login", currentPath())
        const separator = path.includes("?") ? "&" : "?"
        leave(`${path}${separator}reason=session_expired`)
      }),
    [leave]
  )

  const connectedAddress = wallet?.address
  useEffect(() => {
    if (!connectedAddress || connectedAddress === sessionAddress) return
    if (isLeaving.current) return
    isLeaving.current = true
    closeSession()
      .then(() => leave(withReturnPath("/login", currentPath())))
      .catch(() => {
        isLeaving.current = false
      })
  }, [connectedAddress, sessionAddress, leave])

  const signOut = async () => {
    isLeaving.current = true
    setIsSigningOut(true)
    try {
      await closeSession()
    } catch {
      isLeaving.current = false
      setIsSigningOut(false)
      toast.error(
        "You are still signed in. Check your connection and try again."
      )
      return
    }

    logout()
    // A connection in progress would finish after the sign-out: a full load stops it.
    if (isLoading) window.location.replace("/login")
    else leave("/login")
  }

  return { signOut, isSigningOut }
}
