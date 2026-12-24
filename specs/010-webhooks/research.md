# Research: Webhooks and reconciliation (F-13)

Facts checked on **2026-12-24**. Live reads were read-only, after the `.env` check of `.claude/rules/local-checks.md`
passed (local + testnet). No escrow was created and no key was printed. Escrows used are the two T008 escrows of
`specs/008-custody/research.md` §3.

## 1. Standard Webhooks as Trustless Work applies it (#54)

Sources: Trustless Work docs, "Process events reliably" and "Test and troubleshoot"
(`docs.trustlesswork.com/trustless-work/v2-en/webhooks/reliable-processing`, `…/testing`, `…/events`); Standard Webhooks spec
(`github.com/standard-webhooks/standard-webhooks/blob/main/spec/standard-webhooks.md`). Both read 2026-12-24.

| Rule | Exact text or fact | Source |
| --- | --- | --- |
| Signed text | "Join `webhook-id`, `webhook-timestamp` and the raw body with dots: `{id}.{timestamp}.{body}`." | TW reliable-processing |
| Key | "Take the text after `whsec_` in your secret and decode it from base64. That is the key." | TW |
| Signature | HMAC-SHA256 of the signed text with the key, base64. | TW |
| Several signatures | "Split `webhook-signature` by spaces. Accept the delivery if any item equals `v1,` followed by your result." Other versions (`v1a`, `v2a`, asymmetric) are not sent by TW and are skipped. | TW, spec |
| Comparison | "Compare in constant time." | TW, spec |
| Tolerance | "Reject it if `webhook-timestamp` is more than 5 minutes away from your clock." Timestamp = integer Unix **seconds**. | TW, spec |
| Rotation | For 24 h each delivery is signed with the new and the previous secret. | TW (TW-WH-5) |
| Secret | `whsec_` + base64; spec range 24–64 bytes. The secret in this `.env` decodes to **24 bytes** (only prefix and length checked, value not printed). | spec, local check |
| Size | Not stated by TW. The largest escrow object seen (`fixtures/escrow-detail-released.json`, with events) is 5.8 KB. | fixtures |
| Answer | Any non-2xx, a redirect, or > 15 s is a failure. Retries: 8 attempts, a few seconds then 1 m … 24 h, 24 h; `429`/`503` + `Retry-After` honored up to a day; `410` disables the endpoint at once; an endpoint failing for days is disabled and waiting events are cancelled, not replayed. | TW (TW-WH-7) |
| Duplicates | "Save the `id` with a unique constraint and skip it when it already exists. Keep those ids: a retry can arrive days after the first attempt." | TW (TW-WH-6) |
| Test answer | TW's test script expects `204`; a resend of the same id `2xx`; a wrong secret `401`. | TW testing |

**Library or `node:crypto`?** → **`node:crypto`** (`createHmac`, `timingSafeEqual`).

- TW's own verification sample uses only `node:crypto`; the rules above fit in about 30 lines.
- The `standardwebhooks` package (npm 1.4.2, MIT, modified 2026-12-04) would add a dependency for the same HMAC. It also
  owns the body read, and the size limit and the "secret configured" check would sit outside it anyway.
- Risk of writing it ourselves: a bug shared by signer and verifier. Mitigation: a known-answer test with the published
  Standard Webhooks vector. Secret `whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw`, id `msg_p5jXN8AQM9LWM0D4loKWxJek`, timestamp
  `1614265330`, body `{"test": 2432232314}` → `v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=`. **Recomputed locally with
  `node:crypto` on 2026-12-24: match.** The test vector pins the verifier to the standard, not to our own signer.
- Constant time: compare the decoded 32-byte digests with `timingSafeEqual`, after checking that the lengths are equal (it
  throws on different lengths). An item that is not valid base64 or not 32 bytes does not match.

**Size limit: 64 KiB.** About 10× the largest escrow object seen. The body is read with the existing
`readLimitedBody(request, 65_536)` of `src/lib/api/read-limited-body.ts` (#63, on `develop` since d061d27). It refuses a
`Content-Length` above the limit before reading, counts the bytes that really arrive (a chunked body has no
`Content-Length`) and cancels the stream at the limit. It throws `ApiError` (413 `FILE_TOO_LARGE`, or 400
`UPLOAD_INTERRUPTED`). The receiver does not let that error reach the shared JSON error answer: it catches `ApiError`
around this one call and returns `new Response(null, { status: error.status })`, so a 413 or 400 with no body, nothing
stored, and only the step code `size` or `interrupted` in the log. No second reader is written.

**Unknown or odd but authentic events.** After a valid signature, the delivery is from Trustless Work. A non-2xx makes it
retry 8 times and can disable the endpoint (TW-WH-7). So only a body that is unusable at all is refused with `400`: not
JSON, or not an object. Everything else gets a `2xx`:

- The row key is the `webhook-id` header. It is signed, so it is authentic even if the body's `id` is missing or differs.
  A header id longer than the column (80) cannot be stored. It is answered `204` and logged only (`webhook.unstorable`).
- The required columns get safe values: `type` = body `type` if it is a string of ≤ 64 characters, else `"unknown"`;
  `network` = body `data.network` if it is a string of ≤ 16 characters, else `"unknown"`; `occurredAt` = body `timestamp`
  if it is a valid date, else the signed `webhook-timestamp`. Text with a NUL character is unusable (PostgreSQL refuses it).
- Only `type`, `network` and `contractId` decide. Without a usable one the event is `IGNORED` `UNEXPECTED_SHAPE` and logged
  with `alert: true`. A body `id` other than the header's is `ID_MISMATCH` (alert too). An unknown type is `UNKNOWN_TYPE`.
- The secondary fields never make an event ignored. The REST API gives `ledgerSeq` as a numeric string, the webhook docs
  as a number, and no real delivery has been seen. So `ledgerSeq` (0 to 2^63 − 1), `txIndex` and `eventIndex` (0 to
  2^31 − 1) are taken from a number or a numeric string. `txHash` is 64 hex characters, lowercased, or null. Anything else,
  or anything past its column, is stored as null. The names of those fields (never their values) are logged as the warning
  `webhook.odd_fields`. A stored row keeps the duplicate check working.

## 2. What runs after the answer in Next.js 16 (#55)

Sources: `node_modules/next/dist/docs/app/api-reference/functions/after.md`, `…/guides/background-jobs.md`,
`…/file-conventions/route-segment-config/maxDuration.md` (Next.js 16.5.1 installed).

- `after(callback)` runs **after the response is sent**, in the same process. It is allowed in Route Handlers.
- It is **best effort**. It is not retried. It is cut by the route's `maxDuration` and lost if the server stops or crashes.
  The guide says work that must complete needs a durable job; `maxDuration` says the same ("must complete even if a request
  fails → background job").
- Durable options the docs name (the Workflow SDK, a queue) are not installed. Adding one is out of proportion: the project
  already has a durable store (the inbox table) and a periodic caller (`OD-T05`).

**Decision.** The receiver writes the inbox row **before** answering. Then `after()` makes one processing attempt. Any
`RECEIVED` or `FAILED` row older than 30 s is picked up by the scheduler. The 2xx means "stored", so a stop between the
answer and the processing loses nothing. `after()` is supported on a Node.js server (`after.md`, "Platform Support")
and runs for the route's `maxDuration`, a limit the deployment platform sets. The receiver does not raise it: each external
call is already bounded (adapter 15 s), and a cut attempt is simply retried by the scheduler.

## 3. Money sources, measured on the T008 escrows (#57)

Escrow 1 `CDSLTSYKNNIKMX67VZNAVRLTRBCTTJ5NP6KHPLKPNCRPTKK2RCSVPDM3`, protocol fee 0.3 %, platform fee 1 %; release then
withdraw of an excess.

| Source | What it gives | Exact? |
| --- | --- | --- |
| TW `GET /escrows/{id}/deposits` | `fromAddress`, `amount` (decimal string), `txHash`, `ledgerSeq`, `ledgerClosedAt`, asset | Yes: `1.7340267` from the seller, tx `95751e2e…`, ledger 6416166 |
| Horizon `GET /transactions/{hash}/effects?limit=200` (public, no key) | `account_credited` / `account_debited` / `contract_credited` with exact 7-decimal amounts and the account | Yes |
| TW events (`GET /escrows/{id}/events`, also inside `GET /escrows/{id}`) | `payload.netAmount`, `trustlessWorkFee`, `platformFee`: **mixed, undocumented units** | No (below) |

Horizon effects of the T008 transactions:

| Transaction | Credited |
| --- | --- |
| Fund `95751e2e7bb8d7bee06d3c808a705edbdb4efbcf6dffd214aa899efb572c8957` | seller debited 1.7340267; contract credited 1.7340267 |
| Release `b8c833564311033bfab0ec5d68f4e5579569f197645f5fccc3946f8994432d3d` | TW fee account `GDDL743M…MRCYF` 0.0037020; platform wallet `GB7TQW…NXEU` 0.0123402; buyer `GB7734…RT4A` 1.2179784 |
| Withdraw `3633eba850d326faae368be0efb309ac0e9acd31932f940187a360b230702b61` | TW fee account 0.0015000; platform wallet 0.0050000; seller `GDZSKL…576H` 0.4935061 |

Total out = 1.2340206 + 0.5000061 = **1.7340267** = deposits. The ledger balances only with the **withdraw fee rows**
(G-11): without them it is short by 0.0065000.

TW event payloads for the same transactions (read 2026-12-24 from the events endpoint):

- `tw_release`: `amount` "1.2340206", `netAmount` "12179784" (stroops), `trustlessWorkFee` "37020" (stroops),
  `platformFee` "1234.02" (stroops ÷ 100).
- `tw_withdraw`: `trustlessWorkFee` "15000" (stroops), `platformFee` "500" (stroops ÷ 100), `distributions`
  `[{ amount: "0.4935061", address: seller }]`.
- Escrow 2 `CCCKFVGBHPRKG7VNW7MKDFOPXOJKVOQG6DFR24DXT6HWNHTDPDYXZLPF`: `tw_fund.fundedTotal` "23450061" (stroops) next to
  `amount` "2.3450061".

**Decision.**

| Kind | Source |
| --- | --- |
| `DEPOSIT` | TW deposits trail, **only entries whose `assetInfo.contractId` is the order's asset contract** (the escrow's trustline contract, `CBIELTK6…DAMA` for Testnet USDC), as #50's `sellerDeposits` already filters. It is the only source that covers transfers we did not send (third parties, TW-WH-9). Entries sharing a `txHash` are summed into one row, because the key is `(txHash, kind)`. Any other token is ignored: never a row, never an alert, never in a balance. |
| Payouts, returns, excess, fees | Horizon effects of the **confirmed** `txHash`, **only `account_credited` effects whose `asset_code` and `asset_issuer` are the order's asset**, credits summed per recipient. Recipient → kind: buyer → `PAYOUT_TO_BUYER`; seller → `RETURN_TO_SELLER` (cancellation, arbiter for seller) or `EXCESS_TO_SELLER` (withdraw, excess share of arbiter for buyer); platform wallet → `PLATFORM_FEE`; any other recipient whose amount equals the protocol fee of `src/domain/money.ts` → `PROTOCOL_FEE`. |
| Cross-check | Each fee and net amount is compared with `src/domain/money.ts` (same rounding, verified in T008, TW-FEE-5). A mismatch or an unknown recipient → integrity alert `MONEY_MISMATCH`, alert only (no hold, §7). |

`DEPLOY` and `FUND` move no money out of the escrow, so they write no payout rows. Their confirmation never reads Horizon
effects, and a Horizon outage cannot stop a deposit. Only `APPROVE_AND_RELEASE`, `RESOLVE_DISPUTE` and `WITHDRAW_EXCESS`
read effects. For those, "effects not readable yet" keeps the transaction as it is, to be retried.

Rows are unique per `(escrowId, txHash, kind)`, not `(txHash, kind)`: one transaction can deposit into the escrows of two
orders (a contract can do that), and each order keeps its own row for its balance check.

TW event fee fields are not used. Horizon over Stellar RPC events: RPC keeps a short window of history, while reconciliation
may look at transactions days old. `src/lib/stellar-network.ts` already reads Horizon.

The two owner decisions do not change this. Whole-percent fees change only the numbers that `money.ts` computes. Who pays the
fees on an excess return changes which transaction F-05 or F-06 builds, not what the chain shows. The ledger records the
fees either way.

## 4. Events endpoint for reconciliation (#58)

`GET /escrows/{contractId}/events` (read 2026-12-24, both escrows):

- Shape: `{ data, hasMore, nextCursor }`, with `limit`, `order=desc` and an opaque cursor.
- Each row: `kind` (`tw_init`, `tw_fund`, `tw_ms_approve`, `tw_release`, `tw_withdraw`, …), `actor`, `ledgerSeq` (string),
  `txHash`, `ledgerClosedAt`, `topics`, `payload`.
- An order escrow has fewer than 10 events, so one page normally covers it. All pages are read.
- It is the read model: it can lag the chain. Missing = "not yet"; it never decides a failure.

**Spike T014** (2026-12-24, testnet, three throwaway escrows deployed through the beta API with throwaway seller, buyer,
admin and stranger keypairs; script `../reports/webhook-process/harness/events-spike.ts`; fixtures
`src/lib/trustless-work/fixtures/escrow-events*.json`):

| Action | Signed by | Kind | Signer in `payload` |
| --- | --- | --- | --- |
| Deploy | seller | `tw_init` | — (`receiver`, `amount`, `trustline`, `platformFee`) |
| Fund | seller | `tw_fund` | `funder` |
| Milestone status `payment_marked` | buyer | `tw_ms_change` | `serviceProvider` |
| Dispute | buyer | `tw_dispute` | `signer` |
| Dispute | seller | `tw_dispute` | `signer` |
| Dispute | stranger | — | refused at build: "Caller is not authorized to change the dispute flag." |
| Resolve | settlement resolver | `tw_disp_resolve` | `disputeResolver` (`distributions`, fees) |
| Update (before funding) | admin | `tw_update` | `admin` (`changes` per field) |
| Manage milestones | admin | `tw_ms_manage` | `admin` |
| Update (with funds) | admin | — | refused at build: "Provided escrow properties do not match the on-chain state." |
| Approve and release | seller | `tw_ms_approve` + `tw_release`, same transaction | `approver`, `releaseSigner` |

- `actor` is `null` on every row: the signer is read from `payload`.
- Both parties may sign `dispute`; a stranger may not.
- `order=asc` and `order=desc` both work; the adapter reads oldest first, 100 a page.
- **Not seen:** a TTL extension (no API call builds one), a direct token transfer as an event (it shows in the deposits
  trail), `tw_withdraw` in this run (seen in T008), and the webhook `data.rawKind` of each kind (webhooks do not reach
  localhost). They are not mapped from a guess.
- An event names the transaction and the actor. Confirmation then reads the chain: `confirmEscrowTransaction` uses RPC and
  Horizon, and the deposit uses the on-chain escrow and balance (`OD-T11`).

## 5. One writer: what F-04 already gives (merged, PR #121)

- `confirmEscrowTransaction(txId, { requestId })` (`src/server/escrow-transactions.ts`) has no session. It settles by hash
  (RPC, Horizon outside retention), and the network alone ends a transaction. A `BUILT` found on the network counts as sent
  (G-14). The final update is conditional (`BUILT`/`SUBMITTED` only), then the effect runs (deploy → `recordEscrow`).
- `recheckDeposit(orderId, { requestId })` is the #50 contract (`specs/008-custody/plan.md` "What F-13 reuses"), being built
  now. It takes ids, reads current state, and on pass calls `moveOrder(DEPOSIT_VERIFIED)` with the `FUND` transaction. F-13
  calls it; it does not copy it.
- `moveOrder` (`src/server/order-transitions.ts`) is the only writer of the order state. It checks actor, state and deadline
  at the transaction's `submittedAt`. An action with an on-chain step needs a `CONFIRMED` transaction of that step. It is
  idempotent per `escrowTransactionId`, and it uses an optimistic `version`.

So a direct action (G-14) can be accepted without a second writer. The platform records the transaction found on chain as a
`CONFIRMED` escrow transaction of the matching step: signer from the chain, `submittedAt` = ledger close time,
`requestedById` null, no XDR. Then it runs the same effect. The unique `txHash` makes two adopters (webhook and scheduler)
collide safely. No new column is needed.

## 6. Two runs of the scheduler at once (#58)

No lock is needed for correctness. Every write is conditional:

- transaction status `updateMany … where status in (BUILT, SUBMITTED)`;
- order `version`;
- unique `(escrowId, txHash, kind)`, envelope `id` and `txHash`.

To avoid doing the same work twice, an event is **claimed**: `updateMany where id = ? and attempts = <seen>` sets
`attempts + 1`. The run that updates no row skips it. A claim lost in a crash leaves the row `RECEIVED`/`FAILED`, so it is
retried. No `PROCESSING` status or lease column is needed. A Postgres advisory lock was rejected: Prisma's pool does not keep
one connection for a whole run, and a lock held across network calls is worse than duplicate reads.

Limits per run: a 25 s budget, then no new item starts. Up to 25 items per step. Each external call is bounded at 15 s.
Events stop retrying themselves after 10 attempts: they stay `FAILED` and are logged as an alert, and reconciliation of
their order still covers them.

Fairness of reconciliation: oldest-reconciled first. That needs `Escrow.reconciledAt` (migration, `data-model.md`). It
records a run of ours, not escrow data, so `OD-T19` stands.

**Priority.** Open orders always come first. Orders closed in the last 7 days come only after every open order due this run,
and only if their `reconciledAt` is more than 1 hour old. Closed orders are checked at most hourly and can never crowd out
open ones.

**Rate limits.** The scheduler uses the same Trustless Work key that serves people. v2 publishes no numeric limit
(TW-API-9); v1's was 50 requests per 60 s.

Estimate of Trustless Work calls per `reconcileOrder`. Stellar RPC and Horizon calls do not use the key.

| Order | Calls |
| --- | --- |
| `CREATED` with an escrow | events 1 + `recheckDeposit` (read-model, on-chain escrow, balance, deposits ≥ 1) ≈ 5 |
| Other open state | events 1 + deposits 1 = 2 |
| Closed, last 7 days | events 1 + deposits 1 + balance 1 = 3 |
| A `DEPLOY` confirmed in step 1 | + 1 (`recordEscrow` reads the on-chain escrow) |

An unbounded tick of 25 orders could make about 125 calls a minute, more than v1's whole limit. So:

- Each run has a budget of **30 Trustless Work calls**, counted by a per-run counter that the reads increment. No new order
  starts once the budget cannot cover one more (5).
- The **first 429** stops every Trustless Work step of the run. Steps that need no key (Stellar RPC confirmations, deleting
  challenges) go on.
- `Retry-After`, when present (`EscrowServiceError.retryAfterSeconds`), is honored. Without it the wait is 60 s. The wait
  is kept in module memory, and the following ticks skip Trustless Work steps until it ends. It is lost on a restart, which
  costs at most one more 429.
- Webhook processing also calls the key, so it is coalesced per order. An event received before the escrow's last
  `reconciledAt` is covered and marked `PROCESSED` with no call. An event for an escrow reconciled in the last 10 s is left
  `RECEIVED` for the tick. Webhooks then cost at most one reconciliation per order every 10 s, however many deposits a
  stranger sends. `reconciledAt` is set to the time a reconciliation **started**.

## 7. Outside actions and who can cause an alert (G-14, #59)

Roles of an order escrow (`src/domain/escrow-config.ts`):

- seller = approver and release signer;
- buyer = service provider and receiver;
- dispute resolvers = arbiter and settlement resolver;
- platform address = platform wallet;
- admin = a cold key of ours.

Every function that changes an escrow needs one of these signatures. The exceptions are funding or transferring tokens to it
and extending its TTL, which anyone can do. Who may sign `dispute` is checked live in T014.

| On-chain effect | Who can sign it | Accepted when (domain rule, at ledger close time) | Otherwise |
| --- | --- | --- | --- |
| Deposit or transfer of the **order's asset** | anyone | From the seller in `CREATED`: counts toward the amount (#50) → `DEPOSIT_VERIFIED`. From anyone else: excess, recorded as `DEPOSIT` | Never an outside action, never an alert |
| Deposit or transfer of **any other token** | anyone | — | Ignored everywhere: no money row, no balance, no alert |
| TTL extension | anyone | — | Ignored |
| Any event whose actor is not a role or platform address of the order | (should be impossible for role-gated functions) | — | Ignored, logged `reconcile.foreign_actor` |
| Milestone status → `payment_marked` | buyer | `IN_CUSTODY` before the payment deadline → `PAYMENT_NOTICE` (F-05 verifier) | **Alert, no hold** |
| Approval alone | seller | No transition (TW-LC-2) | Ignored |
| Dispute | a party (T014 confirms) | `IN_CUSTODY`/`PAYMENT_MARKED` → `PARTY_DISPUTE` (**F-13** verifier: the escrow reads disputed) | **Alert, no hold** |
| Approve-and-release | seller | `PAYMENT_MARKED` before the confirmation deadline → `SELLER_CONFIRMATION` (F-05 verifier) | Alert **and hold** |
| Resolve | arbiter or settlement resolver | Arbiter: `IN_DISPUTE`, distribution exactly for buyer or for seller (F-07 verifier). Settlement resolver: only when sent by the app | Alert **and hold** |
| Withdraw remaining funds | settlement resolver | Only when sent by the app | Alert **and hold** |
| Any action by the platform wallet, settlement resolver or admin not sent by the app | ours | Never | Alert **and hold** (`PLATFORM_KEY_OUTSIDE_APP`) |
| `updated`, `milestones_managed` | admin (ours) | Never (BR-07) | Alert **and hold** (`ESCROW_CHANGED`), confirmed from the events read, not from the webhook alone |

The hold scope is `OD-B19` (§9). A hold means the escrow's money, roles or
configuration moved in a way the order cannot express. An effect that moves no money and changes no role raises the alert
only. `MONEY_MISMATCH` (our record against the chain) is alert-only too.

A release before the payment notice fails `checkTransition`, so it raises the alert and the hold, with or without F-05.

**Who can cause what**

| Actor | Alert | Hold |
| --- | --- | --- |
| A stranger | **Never**: their deposits, foreign tokens and TTL extensions are ignored or counted as excess, and they hold no role | **Never** |
| The buyer | An out-of-time or out-of-state status change; a dispute outside the allowed states | **Never**: no signature of theirs moves money or changes a role |
| The seller | A dispute outside the allowed states | Only by releasing their own funds to the buyer outside the rules |
| The arbiter (operator) | A resolve outside the rules | Yes |
| The platform's keys | Any action not sent by the app (a leak) | Yes |

Tests (T041) prove each row, and that a stranger's deposit, a foreign token or a TTL extension never raises an alert.

## 8. Where the hold lives

Options, given that the state table is closed:

1. **Columns on `Order`** (`holdAt`, `holdCode`) plus an audit row → **chosen**. It follows the existing
   `settlementIntent`/`settlementIntentAt` lock. `moveOrder` and every build check it in the row they already read, and
   there is one source of truth.
2. A new `IntegrityAlert` table. It keeps a history of several alerts per order, which the audit log already gives.
3. No migration: the block is derived from the audit log. That puts a control decision on a log, and every guard would need
   one more query.

## 9. Decisions of the owner

**Answered on 2026-12-24:** the recommended hold scope (`OD-B19`), D-1 (a) and D-2 (b) (`OD-B20`), whole platform fee percents
(`OD-B16`), and the seller bears the fees of a returned excess (`OD-B17`). The analysis below is kept as the reason.

**Why D-1 and D-2 weigh together.** Suppose nothing automatic runs on a held order (D-1 a) and a hold can never be lifted
(D-2 a). Then whoever can cause a hold can freeze the escrow until an operator acts.

Read literally, #59 puts a hold on every effect that is not allowed. A buyer could then freeze the seller's money alone:

1. In `IN_CUSTODY`, after the payment deadline, the buyer (the service provider) signs one direct milestone status change.
2. It is not allowed, so it raises the alert and holds the order.
3. The payment timeout that should return the seller's USDC never runs. One signature of the buyer locks the seller's money.

**Recommended scope of the hold.** Hold only when the escrow's money, roles or configuration moved in a way the order cannot
express:

- a release, resolve or withdraw outside the rules;
- `updated` or `milestones_managed`;
- any action by the platform's keys outside the app.

An effect that moves no money and changes no role (a milestone status change, an approval alone, a party dispute outside the
allowed states) raises the alert **without** a hold. The order changes in nothing and keeps its rules and time limits.

Why this is enough: the order's next step still works on that escrow. A timeout cancellation goes through dispute and
resolve by the settlement resolver; a dispute goes to the arbiter. A block there protects nothing and only gives one party a
lever over the other.

Against #59: it says "block further actions". This reading keeps the block for every effect that changed what the escrow
holds or who controls it, which is the case its example names (a release before the payment notice). It is narrower than
the literal text, so it needs the owner's yes. The spec applies it until then; switching to the literal reading is one rule
in `classifyOutsideAction`.

Follow-up for the F-06 spec: a cancellation must accept an escrow that is already disputed on-chain, and skip its own
dispute step.

With this scope, only three actors can cause a hold (§7): a seller releasing their own funds early, the arbiter, and the
platform's keys. A buyer cannot. A stranger can cause neither a hold nor an alert.

- **D-1. Do time limits run while an order is on hold?**
  - (a) No. Nothing automatic runs on a held order: no timeout cancels it or opens a dispute.
  - (b) Yes. Timeouts keep running on a held order.

  Recommendation: **(a)**, together with the hold scope above. Under that scope a hold means money or control already moved
  outside the rules. An automatic settlement would act on an escrow that no longer matches the order: with the funds gone it
  fails, and with the roles changed it could pay the wrong party. No party can use (a) to freeze the other's money, because
  only the seller (with their own funds), the arbiter or our keys can cause a hold. Cost: such an order waits past the BR-08
  limits until an operator acts.

  If the owner keeps the literal #59 (a hold on every alert), the recommendation becomes **(b)**, or D-2 (b) becomes
  mandatory. Otherwise a buyer can freeze the seller's funds with one direct signature.

  The spec applies (a) until decided. It binds only the tick steps that F-06 and F-07 add.

- **D-2. How does a held order end?**
  - (a) It stays held. The operator contacts the parties and records the outcome in the audit log. The order never moves
    again.
  - (b) As (a), plus an audited operator command, `pnpm orders:lift-hold <orderId> --reason <text>`. The operator runs it
    after checking the chain. It clears `holdAt`/`holdCode` and writes a `HOLD_LIFTED` audit row; the normal rules and time
    limits then apply again. It never sets a state.
  - (c) A new final outcome. This is not allowed: §5 is closed.

  Recommendation: **(b)**. It costs one script, one audit row and one db test in #59 (T047a), and it is built only if the
  owner chooses it. It is the way out of a false positive, and of a hold whose money question the parties have settled. If
  the owner keeps the literal #59 scope, (b) is needed in any case, for the reason under D-1.
