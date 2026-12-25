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
is or was `IN_DISPUTE`, also after the decision, as for the order itself. Everyone else gets the
`404` of an order that does not exist, on every evidence address.

Every list and file the arbiter opens writes an audit entry (`evidence.list`, `evidence.read`)
**before** anything is read. If the entry cannot be written, the arbiter gets no data (500).

## 3. Limits

| Rule | Value |
| --- | --- |
| Types | JPEG, PNG, WebP, PDF |
| Size | ≤ 4 MiB per file (`MAX_FILE_BYTES`); the request body is capped at the file plus 64 KiB before it is parsed, 16 KiB for a text |
| Count | ≤ 5 files per person, per order and context. Texts do not count toward it |
| Text count | ≤ 5 bank references and ≤ 5 notes per person and order, whatever the context (`OD-B18`). Counted under the order lock, so requests at the same time cannot pass it; a refusal is `409 TEXT_LIMIT_REACHED`. Rows stored before the limit are never deleted, even above it |
| Text | Bank reference ≤ 120 characters, note ≤ 1000, as plain text (spaces collapsed, no invisible characters) |

The server checks the **real content** (magic bytes), not the extension or the declared type,
and refuses a name or declared type that names another of the four types. SVG and HTML are
refused because they can run scripts. A file that ends before its end is refused:

| Type | Complete when | What it misses |
| --- | --- | --- |
| JPEG | Walking its segments leads to the image data and an end marker `FF D9` follows it. Bytes after it are accepted (phone trailers, motion photos) | Damage inside the image data |
| PNG | It ends with the `IEND` chunk | Damage in the middle chunks |
| WebP | The `RIFF` size plus 8 equals the length | A wrong size written by the tool |
| PDF | `%%EOF` in its last 1024 bytes | Damage before the end |

The browser runs the same checks before sending (`src/domain/evidence.ts`), and the server
always runs them again.

## 4. Upload

1. The browser posts the file (multipart, one `file`) or a text (`{ kind, text }` JSON) to
   `POST /api/orders/{id}/evidence?context=PAYMENT_RECEIPT|DISPUTE`. A file goes with
   `XMLHttpRequest`, which reports upload progress.
2. The server checks session, access, context, role, order state and file count **before** it
   reads the body, then size and content. Codes: `specs/009-evidence/contracts/evidence-api.md`.
3. It computes the SHA-256 and stores the object in a **private** bucket under a random key.
   The user's file name is never part of the key. No lock is held meanwhile.
4. Under the order lock it checks role, state, open dispute and count again, and writes the
   `Evidence` row and its audit entry in **one** transaction. Texts are stored encrypted.
5. If that fails, the row is looked up by `storageKey`, under the order lock:
   - **no row**: the object is deleted; if the delete fails, `evidence.orphan_object` is logged
     with the key for the operator;
   - **a row** (the commit went through and its answer was lost): the object stays and the answer
     is `201` with that item, logged as `evidence.commit_unknown_recorded`;
   - **the lookup fails**: the object stays and `evidence.orphan_object` is logged with
     `reason: "unverified"`.
   An object without a row is unreachable (random key, private bucket). Recorded evidence is never
   deleted.

Files pass through the server so the hash and type are verified before anything is recorded.
The 4 MiB limit keeps that within common serverless body limits.

The uploader (`src/features/evidence/ui/evidence-uploader.tsx`) is one component for both contexts:
the order page shows it for disputes when the server lists `DISPUTE` in `canAdd`, and F-05 places it
in *I have paid*. Nothing shows as saved before the `201`. After a lost answer it reads the list again
and looks for the item (same SHA-256, or same text) before it offers another try.

## 5. Download

`GET /api/orders/{id}/evidence/{evidenceId}` checks permission on every request and streams
the file with its stored type, `X-Content-Type-Options: nosniff`,
`Content-Security-Policy: sandbox` and `Cache-Control: private, no-store`. Images show
inline (in the viewer of the order page); PDFs download, with an ASCII `filename` and the exact
name in `filename*`. There are no public or shareable links.

- `next.config.ts` sets the `sandbox` policy for this route: Next applies config headers before the
  route's own and drops a route header of the same name.
- Next drops `Content-Length` from route handler answers, so the body is sent chunked; the size is in
  the list.
- A text item, another order's file and an unknown id answer the same `404`. A missing object
  answers `500` and logs `evidence.object_missing` with the key; storage down answers `503`; a
  storage failure midway ends the answer and logs `evidence.stream_failed`.

## 6. Integrity and privacy

- Evidence cannot be edited or deleted, by users or by the app (database trigger).
- **Files never go on-chain.** When the buyer attaches a receipt, `change-milestone-status`
  may carry `evidence:<evidenceId>` in `newEvidence`: an opaque id that reveals nothing.
- The upload form warns, before sending, to hide data that is not needed and that evidence cannot
  be deleted.
- Kept forever, as the order record (owner decision for F-14).
- File names and texts come from the parties: the app shows them as text only. The storage key
  appears only in the two operator logs above, never in an answer.

## 7. Storage

Any S3-compatible service (AWS S3, Cloudflare R2, Supabase Storage…) through one server-only
module, `src/lib/storage/` (`@aws-sdk/client-s3`, path-style addressing, configured by the `S3_*`
variables). It stores, reads and removes objects under random keys `evidence/<uuid>`, which hold no
user data. Locally, Docker Compose runs `adobe/s3mock`, which checks no credentials and serves
anonymous reads, so it listens on `127.0.0.1` only. The bucket of a real provider must block
public access: steps per provider in [`setup.md`](../guides/setup.md) §7.
