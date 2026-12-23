import { toReturnPath } from "@/helpers/return-path.helper"

type SearchParams = Record<string, string | string[] | undefined>

/** What the URL of a sign-in page says: where to continue and why the person is there. */
export function readArrival({ next, reason, error }: SearchParams) {
  const arrival =
    error !== undefined
      ? ("cancelled" as const)
      : reason === "session_expired"
        ? ("session_expired" as const)
        : undefined

  return { next: toReturnPath(next), arrival }
}
