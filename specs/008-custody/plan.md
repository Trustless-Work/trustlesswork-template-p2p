# Implementation Plan: Custody (F-04)

**Branch**: `008-custody` | **Date**: 2026-12-24 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/008-custody/spec.md`

## Summary

One server-only adapter in `src/lib/trustless-work/` speaks to Trustless Work. A generic pipeline in `src/server/` builds,
checks, relays and confirms escrow transactions, write-ahead, resolving unknown outcomes by hash on Stellar RPC, never by our clock. The deposit is two
seller-signed actions (`DEPLOY`, `FUND`) whose payload the domain builds from the frozen order; a pure verification of
escrow-integration §7 decides `DEPOSIT_VERIFIED`, applied only by `moveOrder`. Two UI parts in `src/features/custody/`. A
`pnpm wallets:create` script and a startup check for the platform addresses. Tracks epic #45 and sub-issues #46–#52.

## Technical Context

**Language/Version**: TypeScript 5 (strict), Node.js 22 (≥ 22.18 for the script). **Primary Dependencies**: new
`@trustless-work/escrow-js@1.0.0-beta.4` (exact). Existing: `@stellar/stellar-sdk` 16 (XDR, keypairs), `@cavos/kit` 0.6.2
(`signXdr`), Zod 4, TanStack Query 5. **Storage**: PostgreSQL, **no migration** ([data-model.md](data-model.md)).
**Testing**: Vitest; recorded Trustless Work, Horizon and Stellar RPC answers as fixtures; `*.db.test.ts` for the pipeline and races; a
testnet E2E by hand ([quickstart.md](quickstart.md)). **Constraints**: no float math for money; no XDR or secret in logs or
answers; style-guide tokens only. **Scale/Scope**: 5 endpoints, 2 UI parts, 1 script, 7 sub-issues.

No `NEEDS CLARIFICATION`. Facts and decisions: [research.md](research.md). Contract: [contracts/custody-api.md](contracts/custody-api.md).

## Constitution Check

| Principle | Status |
| --- | --- |
| I. Spec before code | Pass: spec, plan, tasks before code |
| II. Simplicity | Pass: no migration; one pipeline for both actions; no effect registry (two branches); no `after()` |
| III. Verified | Pass: every check and refusal has a test that fails without it; the deposit runs on testnet; fees are measured (T008) |
| IV. Surgical | Pass: outside new files, only `orders.ts` (four addresses, platform trustline), env, order page slots, docs |
| V. Secure and reproducible | Pass: keys only in `serverEnv` and the adapter; `server-only`; exact pin; nothing written by the script |
| VI. Business rules | Pass: §4.3, §5, BR-01, BR-02, BR-03, BR-07, BR-08, BR-16; `OD-B02`, `OD-B06`, `OD-B09`, `OD-B13` |
| VII. Custody integrity | Pass: relay only server-built XDR (hash, source, signature); state only after chain reads; one transition path |

Re-checked after design: no violations.

## Design

### Adapter (#46) — `src/lib/trustless-work/`

- `client.ts`: `import "server-only"`; one `TrustlessWorkClient({ baseURL, apiKey, timeoutMs: 15000 })` from `serverEnv`.
  Functions: `buildDeploy(payload)`, `buildFund(payload)`, `buildApproveAndRelease(payload)` (our `fetch`, single-release path),
  `sendTransaction(signedXdr)`, `readEscrow(contractId)` (read-model detail), `readEscrowDeposits(contractId, cursor)`,
  `readOnChainEscrow(contractId)`, `readOnChainBalance(contractId)`. Our `fetch` calls reuse base URL, key and timeout.
- `schemas.ts`: Zod per answer, from the live shapes in research §1. `amounts.ts`: string ↔ number, `toFixed(7)`, ≥ 10^8 refused.
- `errors.ts`: `EscrowServiceError` with `kind`, `code`, `status`, `traceId`; `TimeoutError` → `timeout`; 429 → `rate_limited`;
  5xx/network → `unavailable`; Zod failure → `unexpected`; Problem Details 4xx → `rejected`. Message to users mapped by `code`.
- Fixtures in `src/lib/trustless-work/fixtures/` copied from the live answers (keys and personal data absent by nature).
- No escrow helper from `@cavos/kit` (ESLint `no-restricted-imports` on its escrow exports).

### Platform wallets (#47)

- Env: `TRUSTLESS_WORK_API_URL` (default beta), `TRUSTLESS_WORK_API_KEY`, `PLATFORM_WALLET_SECRET_KEY`,
  `SETTLEMENT_RESOLVER_SECRET_KEY`, `ESCROW_ADMIN_ADDRESS`, plus the existing `ARBITER_WALLET_ADDRESS`. One group: all set or
  none; secrets are valid `S…` seeds; the four addresses (two derived) valid and distinct. `escrowEnv.platformAddresses`
  returns `{ platform, settlementResolver, admin, arbiter } | null`. Secret seeds are exposed only to `src/lib/trustless-work/`.
- `src/server/orders.ts`: `areWalletsDistinct` with the four addresses; `assertCanReceive` also for the platform wallet.
- `scripts/wallets-create.ts`: refuses unless testnet; three `Keypair.random()`; friendbot each; `changeTrust` USDC on the
  platform wallet; prints the five env lines once and the cold-storage advice; writes no file.

### Transactions (#48) — `src/server/escrow-transactions.ts`, `src/lib/stellar-transaction.ts`

- `inspectSignedXdr(xdr, expected)` (pure): fee-bump, hash, source, signature, `maxTime`. `findTransaction(hash)` in
  `src/lib/stellar-network.ts`: one RPC `getTransaction` → `{ status, ledger, latestLedgerCloseTime, oldestLedgerCloseTime }`;
  Horizon root then `/transactions/{hash}` only outside retention. `resolveFate(tx, found)` (pure) applies research §2.
- `storeBuilt(tx, order, built)`: lock order row, re-check; return the live `BUILT` of the order if any (alive = not expired by the
  network rule), else insert. A `BUILT` is never replaced by our clock.
- `submit(txId, signedXdr, session)`: inspect → conditional `BUILT → SUBMITTED` with `submittedAt` → `sendTransaction`;
  429 → stays `SUBMITTED` (`TOO_MANY_REQUESTS`, same-hash resend allowed); any other failure → hash lookup first, `FAILED`
  only when certain, else stays `SUBMITTED` (research §2). The answer never moves the order.
- `confirmEscrowTransaction(txId, { requestId })`: no session. Resolves by hash (table in data-model), then applies the effect
  of the action (deploy #49, fund #50). Idempotent: a final transaction returns its status.
- Routes `submit` and `confirm` under `src/app/api/orders/[id]/escrow-transactions/[txId]/`.

### Deposit (#49) — `src/domain/escrow-config.ts`, `src/domain/deposit.ts`, `src/server/deposit.ts`

- `buildEscrowConfig(order, platform, asset)` (pure): exactly escrow-integration §3; `description` = `"<amount> USDC, protocol
  fee <p> %, platform fee <q> %"`. Snapshot test. Used by #50 as the expected configuration.
- `nextDepositStep(order, escrow, transactions, now)` (pure).
- `GET/POST /api/orders/[id]/deposit`: seller readiness (`readWallet`, `MINIMUM_XLM`), `checkTransition(DEPOSIT_VERIFIED)` for
  actor and time, step, then build through the adapter and `storeBuilt`. Deploy effect: create `Escrow`.

### Verification (#50) — `src/domain/deposit-verification.ts`, `src/server/deposit-verification.ts`

- `verifyDeposit(expected, reads)` (pure) → `pass | pending | failed` with the codes of data-model.
- `recheckDeposit(orderId, { requestId })`: reads, verifies, audits a failure, and on pass calls
  `moveOrder({ action: "DEPOSIT_VERIFIED", actor: seller, escrowTransactionId: fund.id })`. Fund effect = `recheckDeposit`.

### Screens (#51, #52) — `src/features/custody/`

- `deposit-flow` (seller): three steps × four phases; explains two approvals; problem messages with fixes; `signXdr` →
  submit → poll confirm every 3 s while `SUBMITTED`; buyer variant "deposit in progress". Server state drives every step.
- `escrow-panel`: `GET /api/orders/[id]/escrow`, own error and retry; viewer and explorer links.
- `OrderRoomView` gains a `custody` slot for the seller's primary action in `CREATED`; the page composes both parts (features
  never import each other).

### What F-13 reuses

`confirmEscrowTransaction(txId, { requestId })` for a webhook or reconciliation that finds a pending `txHash`, and
`recheckDeposit(orderId, { requestId })` for `escrow.deposited`. Both take ids only, fetch current state (`OD-T20`), need no
session, are idempotent, and move orders only through `moveOrder`. F-06's deposit timeout calls `confirmEscrowTransaction` on
any `SUBMITTED` `FUND` before cancelling.

## Project Structure

```text
package.json                                    # + @trustless-work/escrow-js 1.0.0-beta.4, + wallets:create   (#46, #47)
eslint.config.mjs                               # no escrow helpers from @cavos/kit                              (#46)
scripts/wallets-create.ts                                                                                         (#47)
src/lib/trustless-work/{client,schemas,amounts,errors}.ts + fixtures/                                            (#46)
src/lib/env/{server-env-schema,server}.ts, classes/{escrow-env,trustless-work-env}.ts                            (#46, #47)
src/server/orders.ts                            # four addresses, platform trustline                             (#47)
src/lib/stellar-transaction.ts, src/lib/stellar-network.ts, src/lib/schemas/horizon.schema.ts                    (#48)
src/server/escrow-transactions.ts               # build store, submit, confirm                         (#48; #49, #50 add effects)
src/app/api/orders/[id]/escrow-transactions/[txId]/{submit,confirm}/route.ts                                     (#48)
src/domain/{escrow-config,deposit}.ts, src/server/deposit.ts, src/app/api/orders/[id]/deposit/route.ts            (#49)
src/domain/deposit-verification.ts, src/server/deposit-verification.ts                                           (#50)
src/features/custody/{services,hooks,ui,views}/deposit-*                                                          (#51)
src/features/orders/views/order-room-view.tsx   # + custody slot                                                 (#51)
src/server/escrow-panel.ts, src/app/api/orders/[id]/escrow/route.ts, src/features/custody/.../escrow-panel*      (#52)
src/app/(wallet)/(app)/(sections)/orders/[id]/page.tsx                          # one prop each                  (#51, #52)
docs/platforms/trustless-work.md, docs/engineering/escrow-integration.md        # facts of research §1, T008     (#46)
docs/guides/setup.md, .env.example, README.md                                                                    (#47)
docs/engineering/architecture.md, docs/product/app-flow.md, landing content     # "not built yet" text           (#51, #52)
```

## E2E on testnet

[quickstart.md](quickstart.md), in two parts:

- **A, harness (a developer, no person):** throwaway keypairs sign the app challenge with the Cavos prefix (CV-12, the server
  only checks an ed25519 signature), get XLM from friendbot and USDC from the DEX (research §1), and drive the real app on
  `localhost:3000` against Trustless Work beta and testnet: login, offer, order, build, sign with the keypair, submit,
  confirm; a rejected fund resumed with the same escrow; an altered XDR refused; a third-party fund that neither counts nor
  blocks. It uses the platform wallets of T014, so it closes #47 "real deploy".
- **B, Cavos (people):** only what needs the vault: real sign-in, `signXdr` keeping the hash for deploy and fund, the two
  approval windows, a real rejection message, screenshots of the flow and the panel.

Not covered: webhooks (F-13); a deposit confirmed after the deadline (needs a stalled network); a real Trustless Work 429;
mainnet.

## Secrets of `pnpm wallets:create`

The script prints the env lines on stdout and everything else on stderr. Whoever runs it for a task never shows stdout: it is
redirected to a file outside the repo created with mode 600 (`umask 077`), the three app keys are merged into `.env` by a
command that prints only key names, and the admin secret stays only in that file. Reports show public addresses only.

## Complexity Tracking

No constitution violations.
