# Data model: Webhooks and reconciliation (F-13)

`WebhookEvent`, `MoneyMovement` and `AuditLog` exist since F-09 (`docs/engineering/data-model.md` §5) and fit as they are.

## Migration (one, owned by #59)

`prisma/migrations/<timestamp>_order_hold_escrow_reconciled/` adds three nullable columns. No backfill, no lock on existing
rows beyond `ADD COLUMN … NULL`.

| Column | Type | Why |
| --- | --- | --- |
| `Order.holdAt` | `Timestamptz(3)?` | #59: "block further actions" without a new state (business-context §5 is closed). It follows the `settlementIntentAt` lock: `moveOrder` and every build already read the order row. `research.md` §8 |
| `Order.holdCode` | `VarChar(80)?` | The alert code shown to the operator and in the refusal log. The details live in the audit row |
| `Escrow.reconciledAt` | `Timestamptz(3)?` + `@@index([reconciledAt])` | #58: each run reconciles the escrows checked longest ago first, so a batch limit never starves an order. A run of ours, not escrow data (`OD-T19` stands). `research.md` §6 |

#58 depends on `Escrow.reconciledAt`. Whoever starts first (#58 or #59) writes this single migration, and the other rebases
onto it. Two migrations for three columns would be churn.

## What F-13 writes

| Table | When | Columns |
| --- | --- | --- |
| `WebhookEvent` | Authentic delivery with a usable body (#54, #55), **before** the answer | `id` = the signed `webhook-id` header, `type`, `network`, `contractId`, `orderId` (from `Escrow.contractId`, or a `DEPLOY` transaction's `contractId`), `txHash`, `ledgerSeq`, `txIndex`, `eventIndex`, `occurredAt` = envelope `timestamp`. Status `RECEIVED`, or `IGNORED` at once for: another network, no order, `funded`, `milestone_approved`, `ttl_extended`. An unknown type, a body without a usable `type`, `network` or `contractId`, or a body `id` other than the header's is stored `IGNORED` with `lastError` `UNKNOWN_TYPE` / `UNEXPECTED_SHAPE` / `ID_MISMATCH`, and the required columns get the fallbacks of `research.md` §1 (`type`/`network` `"unknown"`, `occurredAt` = `webhook-timestamp`). Odd secondary fields never ignore an event: `ledgerSeq` (int64), `txIndex`, `eventIndex` (int32) from a number or a numeric string, `txHash` lowercased; anything else is null. A header id over 80 characters is not stored, only logged. Never `data.escrow` (`OD-T20`) |
| `WebhookEvent` | Each processing attempt (#55) | Claim: `attempts + 1` where `attempts` = seen. End: `PROCESSED` + `processedAt`; `FAILED` + `lastError` (stable code, ≤ 200 chars, no body, no upstream text) |
| `EscrowTransaction` | Accepted outside action (#59) | Adopted row: `status` `CONFIRMED`, `action` of the step, `signerRole`/`signerAddress` from the chain, `requestedById` null, `txHash`, `ledgerSeq`, `submittedAt` = `expiresAt` = ledger close time, `confirmedAt`, `unsignedXdr` null, `requestId` of the run. Unique `txHash`: a second adopter fails and re-reads |
| `MoneyMovement` | In the DB transaction that confirms a `APPROVE_AND_RELEASE`, `RESOLVE_DISPUTE` or `WITHDRAW_EXCESS` (#57; `DEPLOY` and `FUND` write none and read no effects); for an outside action that raised an alert, on their own after the alert (#59) | Rows from Horizon effects (`research.md` §3), **only credits in the order's asset (`asset_code` + `asset_issuer`)**: `orderId`, `escrowId`, `kind`, `amount`, asset, `fromAddress` (escrow contract), `toAddress`, `txHash`, `ledgerSeq`, `occurredAt`. `createMany … skipDuplicates` on `(escrowId, txHash, kind)`: one transaction can pay into two orders' escrows |
| `MoneyMovement` `DEPOSIT` | In the transaction that verifies the deposit (#50's `moveOrder`), or on its own for deposits after custody (#57) | From the TW deposits trail, **only entries whose `assetInfo.contractId` is the order's asset contract**; any other token is never a row. Summed per `txHash`. `fromAddress` = depositor, `toAddress` = escrow contract |
| `Order` | Integrity alert of a **holding** effect (#59, `research.md` §7) | `holdAt`, `holdCode`, only if `holdAt` is null (the first holding alert wins). Nothing else on the order. Alert-only effects write no column |
| `AuditLog` | Integrity alert (#59) | `action` `INTEGRITY_ALERT`, `entityType` `Order`, `entityId` = order id, `outcome` `ERROR`, `errorCode` = alert code, `actorRole` `PLATFORM`, `metadata` `{ txHash, eventKind, signerRole, contractId }`. Never amounts typed by people, bodies or XDR |
| `Escrow` | After each reconciliation of it, by webhook or tick (#56, #58) | `reconciledAt` = the time that reconciliation **started**, so an event received before it is known to be covered (coalescing, `research.md` §6) |
| `AuthChallenge` | Scheduler (#58) | Deleted when `expiresAt` < now − 24 h |

Nothing else is stored: no escrow balance, role, milestone, event payload or `data.escrow` (`OD-T19`, `OD-T20`).

## Alert codes

| Code | When | Hold |
| --- | --- | --- |
| `OUTSIDE_ACTION_NOT_ALLOWED` | The effect fails the domain rule for that signer, state or moment (for example, a release before the payment notice) | Only if the effect moves money or changes a role (release, resolve, withdraw); not for a status change or a dispute |
| `OUTSIDE_ACTION_UNVERIFIED` | Allowed in principle, but no verifier exists yet for that step (until F-05, F-06 or F-07 adds it) | Same rule |
| `PLATFORM_KEY_OUTSIDE_APP` | The platform wallet, settlement resolver or admin signed something the app did not send | Yes |
| `ESCROW_CHANGED` | `updated` or `milestones_managed`, confirmed from the events read (BR-07) | Yes |
| `MONEY_MISMATCH` | A recipient or an amount in the order's asset differs from `src/domain/money.ts`, or a settled order's deposits ≠ other movements (only when the trail is complete and the asset balance is 0) | No |

The hold scope is `OD-B19`. A stranger can trigger none of
these (`research.md` §7).

## Webhook event states

| From | To | When |
| --- | --- | --- |
| — | `RECEIVED` | Accepted and relevant |
| — | `IGNORED` | Accepted, no action needed (table above) |
| `RECEIVED`/`FAILED` | `PROCESSED` | The order routine finished, whatever it decided (confirmed, "not yet", alert) |
| `RECEIVED`/`FAILED` | `FAILED` | A source was down or an unexpected error happened. Retried by the scheduler while `attempts` < 10 |

"Not yet" (the source lags) is `PROCESSED`. The event was a signal, and reconciliation of the order keeps looking until the
effect shows up.

## Hold

- Set once by the first holding alert. Only `pnpm orders:lift-hold` clears it, with a
  `HOLD_LIFTED` audit row (`OD-B20`).
- `moveOrder` refuses a held order with `409 ORDER_ON_HOLD`, and so does every build of a new transaction.
- `confirmEscrowTransaction` still settles a sent transaction by the network rule and records its money. Its effect on the
  order is skipped and logged (FR-023).
- The order page shows the refusal message of the action. A screen for alerts is out of scope.
