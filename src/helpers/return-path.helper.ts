export const HOME_PATH = "/market"

const INTERNAL_ORIGIN = "http://internal.invalid"
const NOT_A_DESTINATION = /^\/(api|login|signup|onboarding)?(\/|$)/

/** The page to open after sign-in: a page of the app, or the market when it is anything else. */
export function toReturnPath(value: unknown): string {
  if (typeof value !== "string" || !value.startsWith("/")) return HOME_PATH

  // The URL parser reads "//host" and "/\\host" as another site, like browsers do.
  const url = URL.parse(value, INTERNAL_ORIGIN)
  if (url?.origin !== INTERNAL_ORIGIN) return HOME_PATH
  if (NOT_A_DESTINATION.test(url.pathname)) return HOME_PATH

  return url.pathname + url.search
}

/** `path` with the page to continue to, which is left out when it is the default. */
export function withReturnPath(path: string, next: unknown): string {
  const returnPath = toReturnPath(next)
  return returnPath === HOME_PATH
    ? path
    : `${path}?next=${encodeURIComponent(returnPath)}`
}
