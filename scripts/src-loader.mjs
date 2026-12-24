// Lets plain `node` run a script that imports the app's server code (`node --import` this file):
// the `@/` alias, extensionless imports of TypeScript files, `server-only`, and the NODE_ENV that
// Next.js would set. Vitest does the same for the tests (vitest.config.ts).
import { existsSync } from "node:fs"
import { registerHooks } from "node:module"
import { fileURLToPath } from "node:url"

const SRC = new URL("../src/", import.meta.url)
const SERVER_ONLY = new URL(
  "../node_modules/server-only/empty.js",
  import.meta.url
)
const HAS_EXTENSION = /\.[cm]?[jt]sx?$|\.json$/

// eslint-disable-next-line no-restricted-properties -- Next.js sets it for the app; a script must.
process.env.NODE_ENV ??= "development"

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "server-only") {
      return nextResolve(SERVER_ONLY.href, context)
    }
    // Packages resolve as they always do; only the app's own files need help.
    const isAppFile =
      context.parentURL?.startsWith("file:") &&
      !context.parentURL.includes("/node_modules/")
    const local = specifier.startsWith("@/")
      ? new URL(specifier.slice(2), SRC)
      : specifier.startsWith(".") && isAppFile
        ? new URL(specifier, context.parentURL)
        : null
    if (!local || HAS_EXTENSION.test(local.pathname)) {
      return nextResolve(local?.href ?? specifier, context)
    }
    for (const suffix of [".ts", ".tsx", "/index.ts"]) {
      const candidate = new URL(`${local.href}${suffix}`)
      if (existsSync(fileURLToPath(candidate))) {
        return nextResolve(candidate.href, context)
      }
    }
    return nextResolve(local.href, context)
  },
})
