# Research: Evidence and file storage (F-14)

Facts re-checked on 2026-12-24 in the installed packages (`next` 16.5.1), on npm, and against `adobe/s3mock:5.2.3` started alone
on another port (scripts in the scratchpad of this run, not in the repo). Trustless Work and Cavos: nothing is signed or sent here.

## Next.js 16 and the request body

| Fact | Source |
| --- | --- |
| Route Handlers have **no** body size limit. `serverActions.bodySizeLimit` applies only to Server Actions. | `docs/app/api-reference/config/next-config-js/serverActions.md`; `route.md` "Request Body" |
| `request.formData()` and `request.json()` read the whole body into memory before returning. | Web standard; `route.md` shows no limit option |
| `proxyClientMaxBodySize` (default 10 MB) buffers the body only when the proxy runs for that path, and on excess it **truncates silently**: the handler gets a partial body and no error. | `docs/.../proxyClientMaxBodySize.md` "Behavior"; `dist/server/body-streams.js` `getCloneableBody`; cloned only in `dist/server/next-server.js` (~l. 1243) when the proxy is invoked |
| Our proxy never runs on `/api`: `matcher: ["/((?!api|_next|.*\\.).*)"]` (`src/proxy.ts`). The route reads the raw stream. | `src/proxy.ts` |

**Decision.** The limit is applied in the route, before parsing, by `readLimitedBody(request, maxBytes)`:

1. If `Content-Length` is present and larger than the cap: 413 without reading anything.
2. Otherwise read `request.body` chunk by chunk, counting bytes; past the cap, `reader.cancel()` and 413. A false or missing
   `Content-Length` (chunked upload) is caught here.
3. Only then parse: `new Response(bytes, { headers: { "content-type": … } }).formData()`. Checked on Node with a real multipart
   body: the file keeps its name and declared type and is a `File`.

Caps: files `4 × 1024 × 1024` bytes for the file itself, and the request may be at most that plus 64 KiB of multipart headers;
JSON bodies 16 KiB. 4 MiB + 64 KiB stays under the 4.5 MB request limit of common serverless hosts (Vercel's documented figure,
not re-checked in this run). If someone later adds `/api` to the proxy matcher, truncation happens at 10 MB, above our cap, so
a truncated body is still refused, never accepted as a cut-off file.

**Discarded**: `request.formData()` directly (reads 1 GB if sent); a streaming multipart parser such as `busboy` (new dependency
for a 4 MB body we can hold in memory); raising the limit in the proxy (truncates, never refuses).

## S3 client

| Topic | Decision | Why | Discarded |
| --- | --- | --- | --- |
| Library | `@aws-sdk/client-s3` **3.1196.0** (3.1197.0 was published on 2026-12-23 and pnpm's minimum release age refuses it without an exclusion; 3.1196.0 installs clean; `engines.node >=20`), locked in `pnpm-lock.yaml` | Works with every S3-compatible provider named in evidence §7; typed errors (`NoSuchKey`); server-only, so its ~3 MB never reach the browser | `aws4fetch` 1.0.20: we would parse XML errors ourselves. MinIO client: one more API to learn |
| Addressing | `forcePathStyle: true`, always | With `http://localhost:9090` and no path style, the SDK sends `p2p-evidence.localhost` and fails (`XML parse error`, observed). An IP endpoint happened to work because the SDK falls back for IPs. Supabase Storage needs path style; AWS and R2 accept it | A flag with one useful value |
| Checksums | `requestChecksumCalculation` and `responseChecksumValidation` = `"WHEN_REQUIRED"` | The SDK default (CRC32 on every put) worked against s3mock 5.2.3, but S3-compatible providers have rejected it in the past; our own SHA-256 is the integrity proof | Sending `ChecksumSHA256` (s3mock verifies it: a wrong value gives 400, observed); provider support not checked |
| Keys | `evidence/<randomUUID()>` | 122 random bits, no user data (FR-002); fits `storageKey VarChar(200)` | Hash as key: two people uploading the same file would share an object |
| Body of `get` | `Body.transformToWebStream()`, returned as the `Response` body | Streams without buffering | `transformToByteArray()` (4 MB in memory per download) |

### Behaviour of `adobe/s3mock:5.2.3` (observed)

| Call | Result |
| --- | --- |
| put, get (type and length kept), delete | 200, 200, 204 |
| delete of a missing key | 204, like S3 |
| get of a missing key | `NoSuchKey`, 404 |
| wrong credentials | accepted: s3mock does **not** check signatures |
| anonymous `GET /bucket/key` without signature | **200**: the local bucket is readable by anyone who reaches the port |
| `PutPublicAccessBlock` | not implemented (answers a bogus 409); `GetPublicAccessBlock` returns `{}` |
| 4 MiB put + get | ~40 ms |

Consequences: the local stack binds storage to `127.0.0.1` only (already in `compose.yaml`); "bucket blocks public access" cannot
be tested locally and is a deploy instruction (`docs/guides/setup.md`), with the steps of AWS (Block Public Access), Cloudflare
R2 (private by default, no public domain) and Supabase (private bucket). Credentials errors cannot be tested against s3mock.

## Other decisions

| Topic | Decision | Why | Discarded |
| --- | --- | --- | --- |
| Count with simultaneous uploads | Inside the transaction: `SELECT … FROM "Order" WHERE "id" = $1 FOR UPDATE`, then re-read state, dispute and count, then insert | Serializes evidence writes of one order and orders them against `moveOrder` (which updates that row), so a state change and an upload cannot cross. Precedent: `lockPaymentAccounts`. The ESLint rule forbids only `UPDATE`/`INTO "Order"` | Advisory lock: same raw SQL, but blind to state changes. A unique index: cannot express "≤ 5". Serializable isolation: retries everywhere |
| Pre-check | The same checks run before reading the body, without lock | A refused upload never reaches storage in the common case | — |
| Upload before the transaction | Store the object first, then open the transaction | No lock is held while waiting for the network | Upload inside the transaction: locks the order for seconds |
| Failed save | On any error after the put, look up `Evidence` by `storageKey` in a new transaction that first locks the order row with `FOR UPDATE`, as the save does, so a commit still being applied ends before the lookup and "no row" is certain: **no row** → delete the object (if the delete fails, `log.error("evidence.orphan_object", { storageKey, orderId })`); **row exists** → keep the object, `log.warn("evidence.commit_unknown_recorded", { evidenceId })` and answer 201 with the stored item (its SUCCESS audit entry was committed with it; no ERROR entry); **lookup fails** → keep the object, `log.error("evidence.orphan_object", { storageKey, orderId, reason: "unverified" })`. In the other branches the original error stays the answer. Evidence cannot be deleted, so an error answer for recorded evidence would invite a retry and leave a permanent duplicate (PM review, 2026-12-24) | A lost connection during `COMMIT` leaves the outcome unknown: the row may exist, and deleting its object would destroy append-only evidence (`OD-T21`). A left object is unreachable without a row (random key, private bucket), so keeping it is always safe; deleting is safe only when absence is certain | Always delete (destroys recorded evidence); a table of pending uploads (a migration for a rare case); a bucket sweep (out of scope, follow-up) |
| Crash between put and commit | Not covered: an object may stay with no log | Stated honestly; same follow-up sweep | — |
| Row and audit together | `writeAuditLog(entry, tx)` inside the evidence transaction, and `audit.recordedInTransaction()` so `withRequest` does not write a second success row | #64 asks for both together; `withRequest` writes after the handler in another statement. Rejections still get their row from `withRequest` | Two success rows per upload |
| Arbiter access | `writeAuditLog` before returning the list or the file; an error refuses the access | FR-022: an access that cannot be recorded does not happen. `withRequest` audits only mutating methods | Logging only |
| Type detection | Own code in `src/domain/evidence.ts` reading the first and last bytes | Four formats, a dozen lines; pure, so the browser reuses it for early messages | `file-type` (ESM, many formats we refuse) |
| Cut-off rules | JPEG: walk the marker segments from `FF D8` (each `FF xx` with a 2-byte length is skipped whole; `D0`–`D7` and `01` have none) to `FF DA`, then scan the entropy-coded data (`FF 00` is stuffing, `FF D0`–`FF D7` restarts) and continue through any later segments and scans (progressive) until `FF D9`; bytes after it are accepted. PNG ends with the 12-byte `IEND` chunk; WebP `RIFF` size + 8 = length; PDF `%%EOF` in the last 1024 bytes | Samsung cameras append a trailer and motion photos a whole video after `FF D9`, so "last two bytes" refuses real phone photos. The EXIF thumbnail inside `APP1` has its own `FF D9`, so a plain search accepts a file cut after the thumbnail; skipping segments by length does not | Last two bytes `FF D9` (refuses phone photos); searching for any `FF D9` (fooled by the thumbnail); decoding images (new dependency, out of scope) |
| What detection does not cover | Damage in the middle; data appended after a valid JPEG end (accepted on purpose: phone trailers, motion-photo video); PNG with appended data is refused (it must end with `IEND`); PDFs with scripts or attachments | PDFs only download (`attachment`), with `nosniff` and `sandbox`; no antivirus (#61) | — |
| Extension and declared type | An extension is the last `.xxx` of 1–5 letters or digits with at least one letter (`IMG.2024.12` has none), read from the name as it will be shown (no invisible characters, so `photo.exe` + U+200B is caught). It must be one of its type's (`jpg jpeg jpe jfif`, `png`, `webp`, `pdf`). A declared type must match the content; empty, `application/octet-stream`, `image/jpg` and `image/pjpeg` are tolerated | A file named `.exe` must never download as `.exe` | Any unknown extension accepted |
| File name | NFC, last path segment, remove C0/C1 controls and bidi marks (U+200E–200F, U+202A–202E, U+2066–2069), collapse spaces, cut to 120 keeping the extension, fallback `file.<ext>` | Shown and used in `Content-Disposition` only | Keeping the raw name |
| `Content-Disposition` | `inline` for images, `attachment` for PDF, with an ASCII `filename` and `filename*=UTF-8''…` | RFC 6266; non-ASCII names survive | — |
| CSP header precedence | **Checked (#65):** the config wins. Next sets the `next.config.ts` headers first, and `send-response.js` appends a route header only when the name is not present yet, so the route's `sandbox` was dropped (real HTTP request against `next start`). `next.config.ts` adds a later rule for `/api/orders/:id/evidence/:evidenceId` with `sandbox`; the docs say the last rule for the same key wins, and the served header is exactly `Content-Security-Policy: sandbox`. The route keeps setting it too | The app CSP on a file would let it run scripts in the app origin | Excluding the route from the `/:path*` rule (a regex nobody reads twice) |
| `Content-Length` of a file | **Checked (#65):** Next 16 drops `content-length` from every route handler answer (`FORBIDDEN_HEADERS` in `next/dist/server/send-response.js`), and Node sends the body chunked. The route still sets it (the handler answer carries it), and `file.sizeBytes` in the list gives the size | Not fixable from a route handler | Buffering the file to get a length (Node would still not receive the header) |
| Upload progress | `XMLHttpRequest` with `upload.onprogress` in the evidence service | `fetch` has no upload progress in browsers | A progress bar without numbers |
| Taking a photo | A second input `accept="image/*" capture="environment"` shown as *Take photo*; the main input has no `capture` | `capture` on the only input hides the file chooser | — |
| HEIC from iPhones | Refused with a plain message; iOS usually converts to JPEG when the input accepts `image/jpeg` (not verified in this run) | Browsers cannot show HEIC | Converting (out of scope) |
| Where the context goes | `?context=` in the URL, for files and texts | The route can refuse role, state and count before reading the body | A form field: known only after reading 4 MB |
| Integration test location | `src/lib/storage/storage.db.test.ts`, in `pnpm test:db`, with its own bucket `p2p-evidence-test` | `test:db` is already the suite that needs local services; CI gets an s3mock service | A third suite and script |
| Migration | None | `Evidence`, its checks (`evidence_shape_valid`, `evidence_context_valid`) and the append-only triggers exist since F-09 | — |
