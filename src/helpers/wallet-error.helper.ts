import { HttpError } from "@/lib/http"

interface WalletErrorText {
  readonly title: string
  readonly description: string
}

/** Text of the wallet kit, which has no error codes, and what the person can do about it. */
const KNOWN_ERRORS: ReadonlyArray<readonly [RegExp, WalletErrorText]> = [
  [
    /email provider is not supported/i,
    {
      title: "This email provider is not supported",
      description:
        "Use Gmail, Outlook or Proton, or continue with Google or GitHub.",
    },
  ],
  [
    /code is wrong or has expired/i,
    {
      title: "That code is wrong or has expired",
      description: "Check the latest email, or ask for a new code.",
    },
  ],
  [
    /code was just sent/i,
    {
      title: "A code was just sent",
      description: "Check your inbox, or wait a minute to ask for another.",
    },
  ],
  [
    /too many attempts/i,
    {
      title: "Too many attempts",
      description: "Wait a few minutes and try again.",
    },
  ],
  [
    /redirect_uri is not registered|not registered with Cavos|allowed web origins/i,
    {
      title: "This app is not registered in Cavos",
      description:
        "Its owner has to add this address and its callback URLs in the Cavos dashboard (docs/guides/setup.md).",
    },
  ],
  [
    /user rejected|cancelled|window was closed|NotAllowedError|not allowed by the user/i,
    {
      title: "You cancelled",
      description: "Nothing changed. Try again when you are ready.",
    },
  ],
  [
    /allow pop-ups/i,
    {
      title: "The browser blocked a window",
      description: "Allow pop-ups for this site and try again.",
    },
  ],
  [
    /sign-in expired|did not accept this sign-in|no login in progress/i,
    {
      title: "This sign-in expired",
      description: "Start again.",
    },
  ],
  [
    /timed out|took too long|did not load|unavailable right now|failed to fetch|network/i,
    {
      title: "The wallet service did not answer",
      description: "Check your connection and try again.",
    },
  ],
]

const UNKNOWN_ERROR: WalletErrorText = {
  title: "Something went wrong",
  description: "Try again. If it happens again, reload the page.",
}

const SERVER_ERROR: WalletErrorText = {
  title: "The server did not answer",
  description: "Check your connection and try again.",
}

/** Never shows the original text: it is written for developers. */
export function describeWalletError(error: unknown): WalletErrorText {
  if (error instanceof HttpError) {
    return error.kind === "unauthorized" ? UNKNOWN_ERROR : SERVER_ERROR
  }

  const text = error instanceof Error ? `${error.name} ${error.message}` : error
  const known = KNOWN_ERRORS.find(([pattern]) => pattern.test(String(text)))
  return known?.[1] ?? UNKNOWN_ERROR
}
