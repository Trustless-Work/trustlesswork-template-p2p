# Contract: server modules

All are `server-only`: importing one from a client component fails the build.

## `@/lib/db`

`db`: the Prisma client. The only access to the database. `actorRoleOf(actor)` in `@/lib/db/actor-role`.

## `@/lib/api/with-request`

```typescript
export const POST = withRequest(
  { action: "offer.create", entityType: "Offer" },
  async (request, context: RouteContext<"/api/offers">, { requestId, log, audit }) => {
    audit.setActor({ role: "seller", id: userId })
    audit.setEntity(offer.id)
    audit.addMetadata({ direction: "SELL" })
    return Response.json(offer, { status: 201 })
  }
)
```

| Handler result | Response | Audit (POST, PUT, PATCH, DELETE) |
| --- | --- | --- |
| Response below 400 | As returned | `SUCCESS` |
| `throw new ApiError(4xx, code, message)` | `{ code, message, requestId }` | `REJECTED`, `code` |
| `throw new ApiError(5xx, code, message)` | `{ code, message, requestId }` | `ERROR`, `code` |
| Any other throw | 500 `INTERNAL_ERROR`, fixed message | `ERROR`, `INTERNAL_ERROR` |
| Response 4xx / 5xx | As returned | `REJECTED` / `ERROR`, `HTTP_<status>` |

- Every response has `x-request-id`. An incoming one is ignored.
- `redirect()` and `notFound()` work by throwing: return `Response.redirect()` or throw `ApiError` instead.
- GET, HEAD and OPTIONS are logged, not audited.
- If the audit entry cannot be written, the response does not change and `audit.write_failed` is logged.
- The wrapper does not check session, origin or role: each route does (`BFF_SECURITY.mdc`).

## `@/lib/logger`

`createLogger(context)` → `info`, `warn`, `error` `(event, fields?)`. One JSON line: `time`, `level`, `event`,
context, fields. Context wins over fields. Everything goes through `redact`.

## `@/lib/encryption`

`encrypt(plaintext, context)` and `decrypt(value, context)`, with `context = { table, field, ownerId }`.
`decrypt` throws `DecryptionError`, with no detail, for any value it cannot authenticate.
