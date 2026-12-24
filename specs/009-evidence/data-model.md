# Data model: Evidence and file storage (F-14)

**No migration.** `Evidence`, `EvidenceContext`, `EvidenceKind`, the checks `evidence_shape_valid` and
`evidence_context_valid`, and the append-only triggers exist since F-09 (`docs/engineering/data-model.md` §5–§6). `pnpm db:migrate`
must report no change after `prisma/schema.prisma` is left as is.

## Evidence, as F-14 writes it

| Field | `FILE` | `BANK_REFERENCE` / `NOTE` |
| --- | --- | --- |
| `orderId`, `submittedById`, `context`, `kind` | always | always |
| `disputeId` | the open dispute when `context = DISPUTE`, else null (check) | same |
| `textCiphertext` | null | `encrypt(text, { table: "Evidence", field: "textCiphertext", ownerId: submittedById })` |
| `storageKey` | `evidence/<uuid v4>`, unique | null |
| `fileName` | cleaned, ≤ 120 | null |
| `mimeType` | detected: `image/jpeg`, `image/png`, `image/webp`, `application/pdf` | null |
| `sizeBytes` | 1 – 4 194 304 | null |
| `sha256` | 64 lowercase hex of the bytes stored | null |

## Who may submit (FR-010, FR-011)

| Context | Actor | Order state | Also needs | Kinds | Files per person |
| --- | --- | --- | --- | --- | --- |
| `PAYMENT_RECEIPT` | buyer | `IN_CUSTODY` | — | `FILE`, `BANK_REFERENCE` | 5 |
| `DISPUTE` | buyer, seller | `IN_DISPUTE` | a `Dispute` of the order with `decidedAt` null | `FILE`, `BANK_REFERENCE`, `NOTE` | 5 |

Arbiter, platform and third persons never submit. Texts: bank reference 1–120, note 1–1000 characters after trimming.

## Who may read (FR-019)

Buyer and seller of the order, always. The arbiter when the order history has a transition to `IN_DISPUTE` (same rule as
`findOrder`). Anyone else: `ORDER_NOT_FOUND`.

## What one submission writes

In one transaction, after the object is stored:

1. `SELECT "state" FROM "Order" WHERE "id" = $1 FOR UPDATE` (lock; read only).
2. Re-check actor, state, open dispute and file count with the table above.
3. `Evidence` row.
4. `AuditLog` row: `action = evidence.submit`, `entityType = Evidence`, `entityId` = evidence id, `actorRole` `BUYER`/`SELLER`,
   `outcome = SUCCESS`, `requestId` of the request, `metadata = { orderId, context, kind, mimeType, sizeBytes }`. Never the name,
   the text or the key.

Any failure rolls back 3–4. Then `Evidence` is looked up by `storageKey`, under the order lock so that a commit still being applied ends first: no row → the object is deleted; a row (the commit succeeded but its answer was lost) → the object stays and the answer is 201 with that item; lookup failed → the object stays and the log names it. An object is never deleted while a row may point at it (`OD-T21`; research: failed save).

## What an arbiter read writes

One `AuditLog` row before answering: `evidence.list` (`entityType = Order`, `entityId` = order id) or `evidence.read`
(`entityType = Evidence`, `entityId` = evidence id, `metadata = { orderId }`), `actorRole = ARBITER`, `outcome = SUCCESS`.

## Handoff to F-07

F-07 creates the `Dispute` row in the transaction that moves the order to `IN_DISPUTE`, and records `decidedAt` under the same
order lock (or in `moveOrder`), so an upload cannot pass the check while the decision is being written.
