# Contracts: Webhooks and reconciliation (F-13)

## `POST /api/webhooks/trustless-work` (#54, #55)

Public. No session and no same-origin check: the signature is the authentication (`BFF_SECURITY.mdc`). Registered in the
Backoffice as `https://<host>/api/webhooks/trustless-work` (`docs/guides/setup.md` §5). `src/proxy.ts` already skips `/api`.

Order of checks. Each step runs only if the previous one passed:

| Step | Failure → answer | Stored |
| --- | --- | --- |
| 1. `TRUSTLESS_WORK_WEBHOOK_SECRET` is configured | `503`, no body | Nothing |
| 2–3. Raw bytes through the existing `readLimitedBody(request, 65_536)` (`src/lib/api/read-limited-body.ts`): `content-length` first, then a running count | Its `ApiError` is caught around this call only → `new Response(null, { status: error.status })`: `413` (or `400` if the stream broke), no body | Nothing |
| 4. `webhook-id`, `webhook-timestamp`, `webhook-signature` present; timestamp an integer within ±300 s of now | `401`, no body | Nothing |
| 5. HMAC-SHA256 over `{id}.{timestamp}.{raw bytes}` with base64-decoded secret matches any `v1,` item, compared in constant time | `401`, no body | Nothing |
| 6. Parse JSON to an object | Not JSON or not an object → `400`, no body (the only refusal after a valid signature) | Nothing |
| 7. Strict envelope schema (below), body `id` = `webhook-id` | Never refused. A failure stores the row `IGNORED` with `UNEXPECTED_SHAPE` / `ID_MISMATCH` / `UNKNOWN_TYPE` and the fallbacks of `research.md` §1 | One row |
| 8. Insert into the inbox, key = `webhook-id` | Duplicate → `200`. A header id over 80 characters → `204`, logged only | Nothing new |
| 9. New row → `204`; if `RECEIVED`, `after()` → `processEvent(id)` | — | One row |

The answer never echoes the payload or why it was refused. Logs carry `webhook.rejected` with a step code (`size`,
`interrupted`, `headers`, `timestamp`, `signature`, `json`) and never the body, headers or signature. An authentic body of an
unknown shape is logged as `webhook.unexpected_shape` with `alert: true`.

Strict envelope schema (unknown keys are allowed, and `type` is any string, TW-WH-8). A known `type` of
escrow-integration §8 that fails it is stored `IGNORED` (`UNEXPECTED_SHAPE`); the tick's reconciliation of open orders
still covers its effect:

```text
{ id: string 1..80, type: string 1..64, timestamp: ISO date-time,
  data: { network: string, contractId: string 1..56, platformId?: string, rawKind?: string,
          sourceType?: "event" | "deposit", txHash: 64-hex | null,
          ledgerSeq: int ≥ 0, txIndex: int ≥ 0, eventIndex: int ≥ 0, escrow?: unknown } }
```

`data.escrow` is validated as `unknown` and dropped (`OD-T20`).

## `GET /api/cron/tick` (#58)

`Authorization: Bearer <CRON_SECRET>`. The token is compared in constant time with SHA-256 digests of both sides, so the
lengths always match. Missing, wrong or not configured → `401`, no body. Every route segment is `dynamic`.

Answer `200`:

```json
{ "transactions": 3, "events": 1, "orders": 12, "challengesDeleted": 40, "stoppedEarly": false, "ms": 4120 }
```

Each count is the number of items the run attempted. The same object is logged as `cron.tick`, plus the counts of each
result: `confirmed`, `failed`, `notYet`, `alerts`, `errors`.

Steps, in order, each stopped when the 25 s budget runs out. Up to 25 items per step. Trustless Work calls share one run
budget of **30** and stop at the first `429` (`research.md` §6). After a 429, the steps that need the key are skipped until
`Retry-After` (60 s by default) ends, also in the following ticks. Steps 1 and 4 need no key and always run. The answer adds
`"rateLimited": true` and `"twCalls": n`.

1. **Transactions**: `BUILT` with `expiresAt` < now, and `SUBMITTED` with `submittedAt` older than 30 s →
   `confirmEscrowTransaction(id)`. Only the network ends them (#48).
2. **Events**: `RECEIVED`/`FAILED`, `receivedAt` older than 30 s, `attempts` < 10, oldest first → `processEvent(id)`.
3. **Orders**, two queues in one query, open first:
   - (a) escrows of non-final orders, `reconciledAt` nulls first, then oldest;
   - (b) only then, orders closed in the last 7 days whose `reconciledAt` is more than 1 h old (late excess, money not yet
     recorded).

   Each → `reconcileOrder(orderId)`. No new order starts if the call budget left is under 5.
4. **Challenges**: delete `AuthChallenge` with `expiresAt` < now − 24 h.

## Server functions (no session; ids only; idempotent)

| Function | Owner | Does |
| --- | --- | --- |
| `confirmEscrowTransaction(txId, { requestId })` | F-04 (#48), extended by #57 | As merged, plus: for `APPROVE_AND_RELEASE`, `RESOLVE_DISPUTE` and `WITHDRAW_EXCESS`, the money rows in the same DB transaction. `DEPLOY` and `FUND` never read Horizon effects, so a Horizon outage cannot stop a deposit. A held order's move is skipped |
| `recheckDeposit(orderId, { requestId })` | F-04 (#50) | As specified in `specs/008-custody/plan.md`. #57 adds its `DEPOSIT` rows to the DB transaction of its `moveOrder` |
| `storeEvent(envelope)` → `"created" \| "duplicate"` | #55 | Insert as `data-model.md`; resolves `orderId`; `IGNORED` at insert when no action is needed |
| `processEvent(id, { requestId })` | #55 | Claim. If `Escrow.reconciledAt` ≥ the event's `receivedAt`, it is already covered: `PROCESSED`, no call. If the escrow was reconciled in the last 10 s, it is left `RECEIVED` for the tick. Otherwise `reconcileOrder(orderId)`, for every type including `updated`/`milestones_managed` (the alert comes from the events read, never from the webhook alone). Then the status |
| `reconcileOrder(orderId, { requestId })` | #56 (routine), #59 (outside actions) | Below |
| `raiseIntegrityAlert(orderId, code, facts, { hold, requestId })` | #59 | Audit row, plus the hold when `hold` is true (`research.md` §7), in one DB transaction; logs `integrity.alert` with `alert: true` |

`reconcileOrder`, the only routine behind a webhook and the scheduler:

1. Load the order, its escrow and its transactions; set `reconciledAt` = the start time. No escrow → confirm its
   `BUILT`/`SUBMITTED` `DEPLOY` and stop.
2. `confirmEscrowTransaction` for each `BUILT`/`SUBMITTED` transaction of the order.
3. Read all pages of `GET /escrows/{contractId}/events`. For each event with a `txHash` that is not one of the order's
   transactions, run the outside-action check (`research.md` §7):
   - Skipped: deposits and fundings (any actor, any token; step 4 covers them), TTL extensions, approvals alone, and any
     event whose actor is not a role or platform address of the order (`reconcile.foreign_actor` log). These never alert.
   - Allowed and verifiable: adopt the transaction, then call `confirmEscrowTransaction` on it, which runs the same effect.
   - Otherwise: `raiseIntegrityAlert`, with a hold only for effects that move money or change a role. If money moved,
     record that transaction's rows anyway (`movementsOf`, a fact of the chain, FR-015) once the network shows it
     succeeded.
4. Deposits, **order's asset contract only**: if the order is `CREATED` → `recheckDeposit`. Otherwise record the trail's
   `DEPOSIT` rows on their own.
5. A final order whose trail was read completely and whose on-chain balance **in the order's asset** is 0: Σ `DEPOSIT` = Σ
   other kinds, else `MONEY_MISMATCH` (alert only, no hold). Otherwise the check is skipped.

A source that lags or is down never moves anything and never alerts. It is "not yet", or an error that makes the event
`FAILED`.

## Plug-in points for later features

| Feature | Plugs in | Where |
| --- | --- | --- |
| F-05 (#68–#71) | The `MARK_PAID` and `APPROVE_AND_RELEASE` effects and their chain verifiers; `WITHDRAW_EXCESS` built by the app | The effect map of `confirmEscrowTransaction` (today `ORDER_ACTION_OF`) and the verifier map of the outside-action check |
| F-06 | `RESOLVE_DISPUTE` (cancellations, settlement resolver) and `DISPUTE` by the platform wallet; deposit and payment timeouts as a tick step | Same maps; one more step in `runTick` before "Orders" |
| F-07 | `RESOLVE_DISPUTE` by the arbiter (distribution check); `CONFIRMATION_TIMEOUT` dispute; the 48 h SLA alert (P-10) as a tick step | Same maps; one more tick step |

The money rows need no plug-in: they come from the effects of any confirmed transaction, whatever its action.
