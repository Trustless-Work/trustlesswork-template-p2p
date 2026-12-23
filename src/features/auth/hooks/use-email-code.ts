"use client"

import { useEffect, useState } from "react"
import { useMutation } from "@tanstack/react-query"

import { useWallet } from "@/hooks/use-wallet"

const RESEND_SECONDS = 60
const MAX_ATTEMPTS = 3

/** Email sign-in: one code at a time, three attempts for each (CV-9). */
export function useEmailCode() {
  const { sendOtp, verifyOtp } = useWallet()
  const [email, setEmail] = useState<string | null>(null)
  const [attempts, setAttempts] = useState(0)
  const [secondsLeft, setSecondsLeft] = useState(0)

  const isWaiting = secondsLeft > 0
  useEffect(() => {
    if (!isWaiting) return
    const timer = setInterval(
      () => setSecondsLeft((seconds) => Math.max(0, seconds - 1)),
      1000
    )
    return () => clearInterval(timer)
  }, [isWaiting])

  const verification = useMutation({
    mutationFn: ({ to, code }: { to: string; code: string }) =>
      verifyOtp(to, code),
    onError: () => setAttempts((count) => count + 1),
  })
  const delivery = useMutation({
    mutationFn: sendOtp,
    onSuccess: (_, to) => {
      setEmail(to)
      setAttempts(0)
      setSecondsLeft(RESEND_SECONDS)
      verification.reset()
    },
  })

  return {
    /** Where the code was sent; null until then. */
    email,
    sendCode: delivery.mutate,
    isSending: delivery.isPending,
    verifyCode: (code: string) =>
      email && verification.mutate({ to: email, code }),
    isVerifying: verification.isPending,
    secondsLeft,
    attemptsLeft: MAX_ATTEMPTS - attempts,
    error: delivery.error ?? verification.error,
    changeEmail: () => {
      setEmail(null)
      delivery.reset()
      verification.reset()
    },
  }
}
