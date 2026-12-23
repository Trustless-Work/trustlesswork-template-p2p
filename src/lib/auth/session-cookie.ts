import "server-only"

import type { NextResponse } from "next/server"

import { clientEnv } from "@/lib/env"

export const SESSION_COOKIE = "p2p_session"
export const SESSION_LIFETIME_MS = 7 * 24 * 60 * 60_000

export function setSessionCookie(response: NextResponse, token: string): void {
  response.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    // Safari drops Secure cookies on http://localhost.
    secure: clientEnv.app.url.startsWith("https:"),
    maxAge: SESSION_LIFETIME_MS / 1000,
  })
}

export function clearSessionCookie(response: NextResponse): void {
  response.cookies.delete(SESSION_COOKIE)
}
