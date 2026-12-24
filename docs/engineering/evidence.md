# Evidence and Files

How receipts, images and PDFs are submitted, stored and shown. Decisions: `OD-B07`,
`OD-B14`, `OD-T18`. Stored fields: [`data-model.md`](data-model.md) §5 (`Evidence`).

## 1. When

| Context | Who | Order state | Kinds |
| --- | --- | --- | --- |
| `PAYMENT_RECEIPT` | Buyer | `IN_CUSTODY`, while marking the order paid. Optional. | File, bank reference |
| `DISPUTE` | Buyer or seller | `IN_DISPUTE`, until the arbiter decides | File, bank reference, note |

A receipt helps the seller find the payment. It is **not** proof and never releases the
asset (BR-05).

## 2. Who can see it

Only the buyer, the seller and the arbiter of that order. The arbiter sees it once the order
is `IN_DISPUTE`. Everyone else gets `404`.

## 3. Limits

| Rule | Value |
| --- | --- |
| Types | JPEG, PNG, WebP, PDF |
| Size | ≤ 4 MB per file |
| Count | ≤ 5 files per person, per order and context |
| Text | Bank reference ≤ 120 characters, note ≤ 1000 |

The server checks the **real content** (magic bytes), not the extension or the declared type.
SVG and HTML are refused because they can run scripts.

## 4. Upload

1. The browser posts the file to `POST /api/orders/{id}/evidence`.
2. The server checks session, role, order state, count, size and content type.
3. It computes the SHA-256 and stores the object in a **private** bucket under a random key.
   The user's file name is never part of the key.
4. It writes the `Evidence` row and the audit entry. If this fails, it deletes the object.

Files pass through the server so the hash and type are verified before anything is recorded.
The 4 MB limit keeps that within common serverless body limits.

## 5. Download

`GET /api/orders/{id}/evidence/{evidenceId}` checks permission on every request and streams
the file with its stored type, `X-Content-Type-Options: nosniff`,
`Content-Security-Policy: sandbox` and `Cache-Control: private, no-store`. Images show
inline; PDFs download. There are no public or shareable links.

## 6. Integrity and privacy

- Evidence cannot be edited or deleted, by users or by the app (database trigger).
- **Files never go on-chain.** When the buyer attaches a receipt, `change-milestone-status`
  may carry `evidence:<evidenceId>` in `newEvidence`: an opaque id that reveals nothing.
- The upload form warns users to hide data that is not needed.

## 7. Storage

Any S3-compatible service (AWS S3, Cloudflare R2, Supabase Storage…) through one server-only
module, `src/lib/storage/` (`@aws-sdk/client-s3`, path-style addressing, configured by the `S3_*`
variables). It stores, reads and removes objects under random keys `evidence/<uuid>`, which hold no
user data. Locally, Docker Compose runs `adobe/s3mock`, which checks no credentials and serves
anonymous reads, so it listens on `127.0.0.1` only. The bucket of a real provider must block
public access: steps per provider in [`setup.md`](../guides/setup.md) §7.
