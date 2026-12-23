import type { MetadataRoute } from "next"

import { clientEnv } from "@/lib/env"

/** Only public pages. Everything under `(wallet)` is `noindex`. */
export default function sitemap(): MetadataRoute.Sitemap {
  return [{ url: new URL("/", clientEnv.app.url).href }]
}
