# Contract: evidence API

All answers carry `x-request-id`. Errors are `{ code, message, requestId }`. All need a session (401 `UNAUTHENTICATED`). `POST`
needs the `Origin` of the app (403 `ORIGIN_NOT_ALLOWED`), checked first. A malformed or foreign order id gives 404
`ORDER_NOT_FOUND`, the same answer as a missing order.

| Endpoint | Input | Success | Errors |
| --- | --- | --- | --- |
| `POST /api/orders/[id]/evidence?context=` | `multipart/form-data` with one `file`, or JSON `{ kind, text }` | 201 `EvidenceItem` | below |
| `GET /api/orders/[id]/evidence` | — | 200 `{ items: EvidenceItem[], canAdd: CanAdd[] }` | 404 |
| `GET /api/orders/[id]/evidence/[evidenceId]` | — | 200, the bytes | 404 `ORDER_NOT_FOUND`, 404 `EVIDENCE_NOT_FOUND`, 404 for a text item, 500, 503 |

`context` = `PAYMENT_RECEIPT` | `DISPUTE`. `kind` in JSON = `BANK_REFERENCE` | `NOTE`.

`EvidenceItem` = `{ id, context, kind, author: { role: "buyer" | "seller", displayName, shortAddress }, createdAt, text | null,
file: { name, mimeType, sizeBytes, sha256 } | null }`. Oldest first. No storage key, no URL other than the API path.

`CanAdd` = `{ context, kinds, filesLeft, textsLeft }`, only for the contexts this person may use now. Empty for the arbiter.
`textsLeft` = `{ BANK_REFERENCE?, NOTE? }`: for each text kind of the context, how many this person can still add to the
order (5 minus those already stored, in any context, never below 0; `OD-B18`).

## Codes of `POST`, in the order they are checked

| Code | Status | When |
| --- | --- | --- |
| `ORDER_NOT_FOUND` | 404 | Not a party and not the arbiter of a disputed order |
| `VALIDATION_FAILED` | 400 | Missing or unknown `context` |
| `EVIDENCE_NOT_ALLOWED` | 403 | Arbiter, or a party that cannot use this context (seller and `PAYMENT_RECEIPT`) |
| `ORDER_STATE_NOT_ALLOWED` | 409 | Wrong state, or the dispute is decided or missing |
| `EVIDENCE_LIMIT_REACHED` | 409 | 5 files already, when the body is multipart |
| `TEXT_LIMIT_REACHED` | 409 | JSON: 5 texts of this `kind` already in the order by this person, in any context (`OD-B18`); checked under the order lock, after the body is read |
| `UNSUPPORTED_BODY` | 415 | Neither multipart nor JSON |
| `FILE_TOO_LARGE` | 413 | Announced or received size above the cap (file cap + 64 KiB, or 16 KiB for JSON) |
| `VALIDATION_FAILED` | 400 | JSON: `kind` not allowed in the context, text empty or too long |
| `UPLOAD_INTERRUPTED` | 400 | The body stopped arriving before its end |
| `FILE_MISSING` | 400 | Multipart without exactly one `file` |
| `FILE_EMPTY` | 422 | Zero bytes |
| `FILE_TYPE_NOT_ALLOWED`, `FILE_TYPE_MISMATCH` | 415 | Not one of the four; name (shown without invisible characters) or declared type names another type |
| `FILE_INCOMPLETE` | 422 | End marker missing (FR-006) |
| `STORAGE_UNAVAILABLE` | 503 | The put failed; nothing recorded |

Role, state and limit are checked again under the order lock: a request that passed the first check can still get the 409.

If the save fails after the file was stored, the server looks the row up under the order lock. When the row exists (the commit went through and its answer was lost) the answer is 201 with that item; otherwise the original error is the answer.

## Headers of the file

| Header | Value |
| --- | --- |
| `Content-Type` | stored `mimeType` |
| `Content-Length` | stored `sizeBytes` in the handler's answer; Next 16 drops it on the wire and sends the body chunked (research) |
| `Content-Disposition` | `inline` (images) or `attachment` (PDF); `filename="<ascii>"; filename*=UTF-8''<encoded>` |
| `X-Content-Type-Options` | `nosniff` |
| `Content-Security-Policy` | `sandbox` (also set in `next.config.ts`, whose headers win over the route's) |
| `Cache-Control` | `private, no-store` |

A missing object answers 500 and logs `evidence.object_missing`; storage down answers 503 `STORAGE_UNAVAILABLE`.
Each arbiter request to either `GET` writes its audit row first; if that fails, 500 and no data.
