# Data Model: Data Layer and Traceability (F-09)

The model is [`docs/engineering/data-model.md`](../../docs/engineering/data-model.md) §5–§6, implemented as written.
After this feature `prisma/` is the source and that document follows it.

## Differences from the document

| Change | Why |
| --- | --- |
| `BEFORE TRUNCATE` triggers on `OrderTransition`, `MoneyMovement`, `Evidence`, `AuditLog` | Row triggers do not run on `TRUNCATE` (R11, FR-006) |
| `evidence_shape_valid` also requires `"sizeBytes" IS NOT NULL` | A check passes when its result is null, so a file without size was accepted (FR-008) |

## Vocabulary

| Code (`src/domain`) | Database enum | Link |
| --- | --- | --- |
| `ORDER_STATES` | `OrderState` | Equal, compared by a test |
| `OFFER_DIRECTIONS` | `OfferDirection` | Equal, compared by a test |
| `ACTORS` (lowercase) | `ActorRole` (uppercase) | `actorRoleOf()`, exhaustive (R12) |

## Protected value

`v1.<iv>.<tag>.<ciphertext>`, each part in base64url. Bound to `{ table, field, ownerId }`.

## Configuration

| Variable | Side | Rule |
| --- | --- | --- |
| `DATABASE_URL` | server | required `postgresql://` or `postgres://` URL |
| `DATA_ENCRYPTION_KEY` | server | required, base64 of exactly 32 bytes |
