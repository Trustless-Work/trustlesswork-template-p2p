# Contracts: Foundation Modules (F-00)

What later features may rely on.

| Import | Contract |
| --- | --- |
| `@/lib/env` → `clientEnv` | `clientEnv.app.url`, `clientEnv.stellar.network`. Safe everywhere |
| `@/lib/env/server` → `serverEnv` | `serverEnv.runtime.nodeEnv`. The build fails if a client component imports it |
| `@/lib/http` → `http` | `get(path, options?)`, `post`, `put`, `patch`, `delete(path, body?, options?)` → `Promise<unknown>`; the caller parses with Zod |
| `@/lib/http` → `HttpError` | `kind`, `status` (`null` without a response), `code`, `requestId`, `message`. Reads the `{ code, message, requestId }` error body of #13 |
| `@/lib/http` → `onUnauthorized(handler)` | Called on every 401 before the rejection; returns an unsubscribe function. Deciding between logout and expired session belongs to F-01 (`BFF_SECURITY.mdc`) |
| `@/lib/query-client` → `createQueryClient()` | Retries only network and 5xx failures, twice; mutations never |
| `@/providers/query-provider` | Mounted in `src/app/(wallet)/layout.tsx` |
| `@/components/ui/form` | `Form`, `FormField`, `FormItem`, `FormLabel`, `FormControl`, `FormDescription`, `FormMessage` (API of `DAPP.mdc`) |
| `@/components/ui/sonner` | `Toaster`; call `toast` from `sonner` |

`HttpError.kind` by status: 400/422 `validation`, 401 `unauthorized`, 403 `forbidden`, 404 `not_found`,
409 `conflict`, 429 `rate_limited`, other 4xx `client`, 5xx `server`, no response `network`,
a success body that is not JSON `invalid_response`.
Aborted requests reject with the original abort error.
