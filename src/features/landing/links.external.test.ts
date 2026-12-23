import { it } from "vitest"

import { externalLinks } from "./links"

/** The site is up but refuses robots, as Cavos does with GitHub Actions. */
const REFUSED = [403, 429]

it.concurrent.for(externalLinks)(
  "%s answers",
  { retry: 2, timeout: 20_000 },
  async (href, { expect, skip }) => {
    const { status } = await fetch(href, {
      signal: AbortSignal.timeout(15_000),
    })

    // Skipped, not passed: the report shows that it was not verified.
    skip(REFUSED.includes(status), `not verified: answered ${status}`)
    expect(status).toBe(200)
  }
)
