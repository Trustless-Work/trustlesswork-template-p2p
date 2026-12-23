import { expect, it } from "vitest"

import { externalLinks } from "./links"

it.concurrent.each(externalLinks)(
  "%s answers",
  { retry: 2, timeout: 20_000 },
  async (href) => {
    const response = await fetch(href, { signal: AbortSignal.timeout(15_000) })

    expect(response.status).toBe(200)
  }
)
