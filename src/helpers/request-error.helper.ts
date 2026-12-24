import { HttpError } from "@/lib/http"

export interface ErrorText {
  readonly title: string
  readonly description: string
}

/** What to tell people about a failed request, by the code of the answer. Never the message itself. */
export function describeRequestError(
  error: unknown,
  byCode: Readonly<Record<string, ErrorText>>
): ErrorText {
  const known = error instanceof HttpError && byCode[error.code ?? ""]
  return (
    known || {
      title: "The server did not answer",
      description:
        "Check your connection, and check if it was saved before you try again.",
    }
  )
}
