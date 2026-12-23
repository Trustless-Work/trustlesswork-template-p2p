import type { MetadataRoute } from "next"

import { clientEnv } from "@/lib/env"

/** App pages are not blocked here: a crawler has to read their `noindex`. */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: "/", disallow: "/api/" },
    sitemap: new URL("/sitemap.xml", clientEnv.app.url).href,
  }
}
