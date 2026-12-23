import { NextResponse, type NextRequest } from "next/server"

import { REQUESTED_PATH_HEADER } from "@/lib/auth/requested-path"

/** Only tells the layouts which page was asked for: they cannot read it. Access is decided there. */
export function proxy(request: NextRequest) {
  const headers = new Headers(request.headers)
  headers.set(
    REQUESTED_PATH_HEADER,
    request.nextUrl.pathname + request.nextUrl.search
  )
  return NextResponse.next({ request: { headers } })
}

export const config = {
  // Every page: a private one that is missing here would lose its return path.
  matcher: ["/((?!api|_next|.*\\.).*)"],
}
