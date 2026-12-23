import "server-only"

import { cookies, headers } from "next/headers"
import { redirect } from "next/navigation"

import { withReturnPath } from "@/helpers/return-path.helper"

import { REQUESTED_PATH_HEADER } from "./requested-path"
import { getPageSession, type AuthSession } from "./session"
import { SESSION_COOKIE } from "./session-cookie"

/** For private layouts and pages: without a session it goes to sign-in, and back afterwards. */
export async function requirePageSession(): Promise<AuthSession> {
  const session = await getPageSession()
  if (session) return session

  const [cookieStore, headerStore] = await Promise.all([cookies(), headers()])
  const path = withReturnPath("/login", headerStore.get(REQUESTED_PATH_HEADER))
  if (!cookieStore.has(SESSION_COOKIE)) redirect(path)

  // There was one and it ended. Signing out removes the cookie, so it never gets here.
  const separator = path.includes("?") ? "&" : "?"
  redirect(`${path}${separator}reason=session_expired`)
}
