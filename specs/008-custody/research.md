# Research: Custody (F-04)

Facts re-checked on 2026-12-24 against primary sources. Read-only calls to `https://beta.api.trustlesswork.com` ran after the
`.env` check of `.claude/rules/local-checks.md` (OK, local + testnet); the key was never printed. No escrow was created.

## 1. Facts re-checked

| ID | Source | Result | Changes our docs? |
| --- | --- | --- | --- |
| TW-SDK-4 | npm `@trustless-work/escrow-js@1.0.0-beta.4` (dist-tag `beta`, published 2026-12-09), `dist/index.js` | `approveAndReleaseMilestones` always calls `/escrow/multi-release/v2/approve-and-release-milestones`. **No single-release approve-and-release.** Docs page `escrow-js-sdk/escrows/approveandreleasemilestones` says "Multi-release only". | No: confirms G-10. REST fallback stays (§9) |
| Pin | npm dist-tags | `beta` = `1.0.0-beta.4`, `latest` = `1.0.0-beta.1` (older). **Pin `1.0.0-beta.4` exactly**, no caret. | New fact |
| TW-SDK-2 | same package, `HttpTransport` | No default timeout: `timeoutMs` undefined means no abort. A timeout raises a `DOMException` `TimeoutError`, which `toTrustlessWorkError()` returns unchanged. `development` and `mainNet` both equal `https://beta.api.trustlesswork.com`. | Yes: the adapter must set `timeoutMs` and map the timeout itself |
| TW-SDK-5 | same package | No method for `GET /escrow/single-release/v2/{id}` (on-chain), `/escrow-balances` or `/escrows/{id}/deposits`. The transport is private. | Yes: the adapter calls these with its own `fetch`, same base URL and key, and `parseProblemDetailsFromResponse` |
| SDK types | `dist/types.payload-*.d.ts` vs live answers | Types lag the API: `EscrowSummary` lacks `contractVersion`, `anomalies`, `asset.decimals`, `asset.resolved`; `EscrowDeposit` has `asset: string` but the API sends `assetInfo: {…}`; `EscrowDetail` lacks `eventsHasMore`, `depositsHasMore`, `depositsTotal`. | Yes: Zod schemas are ours; SDK types are not trusted |
| TW deploy trustline | Docs `api-rest/deploy/initialize-escrow` (OpenAPI `TrustlineV2Dto`) vs SDK `DeployTrustline` | REST takes `contractId` **or** `symbol` + `address`; the SDK type requires `{ contractId, symbol }`. Testnet USDC SAC = `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA` (computed with `Asset.contractId(Networks.TESTNET)`, equal to the live `asset.contractId`). `milestones` is optional in REST, required in the SDK type. | Small: send `{ contractId, symbol }` |
| §7 milestone field | Live `GET /escrows?scope=all&type=single-release&includeSnapshot=true` and `GET /escrow/single-release/v2/{id}` | Read milestones have `approvals: { target, approvalCount, approvedBy }`, **not** `approvalsTarget`. Snapshot `trustline` is `{ address: <SAC id> }`; on-chain `trustline` is `{ address, contractId, symbol }`, all the SAC id. `platformFee` is a percent (`1`). On-chain also returns `receiverMemo`, `contractBaseId`, `balance: 0`. | Yes: §7 compares `approvals.target` and the SAC id |
| TW-API-6 | Same live reads | Read-model amounts are decimal strings; **on-chain escrow and `escrow-balances` amounts are JSON numbers** (`"balance": 1`). | Yes: numbers are converted with `toFixed(7)`, refused at or above 10^8 (15 significant digits are exact in a double) |
| `escrow-balances` | Live | `[{ address, balance, decimals }]`. | Shape recorded |
| Detail | Live `GET /escrows/{id}` | `{ escrow, events, eventsHasMore, deposits, depositsHasMore, depositsTotal }`; deposit = `{ fromAddress, assetInfo, amount, txHash, ledgerSeq, ledgerClosedAt }`; events `tw_init`, `tw_fund`. | Shape recorded |
| Unknown escrow | Live | Read-model: `404 ESCROW_NOT_FOUND`. Malformed id: `400 BAD_REQUEST`. On-chain read of a non-escrow contract: `503 STELLAR_UNKNOWN_CONTRACT_METHOD`. | Yes: 404 right after deploy = "not indexed yet"; 503 on the on-chain read is unavailability, not proof |
| TW-TX-3 | Docs `api-rest/stellar/send-transaction` | Three shapes confirmed. No Trustless Work endpoint looks up a transaction by hash; the docs say to use `getTransaction(txHash)` (Stellar RPC). | Yes: resolve by hash on Stellar RPC (below) |
| Horizon tx | `horizon-testnet.stellar.org/transactions/{hash}` (2026-12-24) | Known hash → 200 `{ successful, ledger, created_at, source_account }`; unknown → 404. | New fact |
| Horizon ledger | `GET horizon-testnet.stellar.org/` (Horizon 30.0.0) | Root answers `ingest_latest_ledger`, `history_latest_ledger`, `history_latest_ledger_closed_at` (`2026-12-24T08:40:54Z`, equal to `/ledgers?order=desc&limit=1`). A 404 for a hash and the ledger come from **two** requests, and the public host gives no instance id in its headers, so both may not hit the same node. | New fact: why Horizon is only the fallback |
| Stellar RPC | `POST soroban-testnet.stellar.org` `getTransaction` (2026-12-24) | **One answer** carries `status` (`SUCCESS`, `FAILED`, `NOT_FOUND`), `ledger`, `createdAt`, and the window of that node: `latestLedger`, `latestLedgerCloseTime`, `oldestLedger`, `oldestLedgerCloseTime` (unix seconds). Retention seen: about 7 days (ledger 6294643 → 6415602). | New fact: chosen for hash resolution |
| TW send errors | Docs `api-rest/errors/stellar/*`, `errors/generic-http/too-many-requests` | `TOO_MANY_REQUESTS` 429 is "transport-level". `STELLAR_TX_BAD_SEQ` 409, `STELLAR_TX_TOO_LATE` 422, `STELLAR_TX_OPERATION_FAILED` 422 (operations failed: the transaction was applied), `STELLAR_TX_FAILED` 500, `STELLAR_TX_INTERNAL_ERROR` 503 ("transient"), `STELLAR_HORIZON_UNREACHABLE`/`UNMAPPED` 500, `STELLAR_RPC_TIMEOUT` 500. Validation before the network: `STELLAR_INVALID_SIGNED_XDR`, `STELLAR_TX_UNPARSEABLE`, `STELLAR_TX_FEE_BUMP_REJECTED`, `STELLAR_TX_TOO_EARLY`, `STELLAR_TX_BAD_AUTH`, `STELLAR_TX_BAD_AUTH_EXTRA`, `STELLAR_TX_INSUFFICIENT_FEE`, `STELLAR_TX_INSUFFICIENT_BALANCE`, `STELLAR_TX_NO_SOURCE_ACCOUNT` (all 422), plus `AUTH_*` 401/403. No duplicate-submission code is documented. | Yes: classification below |
| Testnet USDC | Horizon `GET /paths/strict-send?source_asset_type=native&source_amount=100&destination_assets=USDC:GBBD…` and `/order_book` (2026-12-24 08:40Z) | One direct path (no hops): 100 XLM → 199.2196986 USDC. Order book: asks of 37,260 USDC at 9.259 XLM. Friendbot gives 10,000 XLM. | Yes: harness accounts buy USDC with a `pathPaymentStrictSend`; no faucet step. Testnet liquidity can vanish: the Circle faucet stays the fallback |
| G-11, TW-FEE-3 | Docs `api-rest/deploy/withdraw-remaining-funds` | Still says nothing about fees. | Unchanged: measured by T008 |
| TW-FEE-5 | Docs | v2 still gives no rounding. | Unchanged: measured by T008 |
| TW-ROLE-*, TW-TX-7 | Docs `initialize-escrow` | `admin` "MUST be distinct from every other role"; `disputeResolvers` "Cannot overlap". | No change |
| CV-13 | `@cavos/kit@0.6.2` (installed), `signXdr` JSDoc | Returns the signed XDR, does not submit; source-account auth keeps the hash; auth entries naming this account are re-signed. `latest` is 0.7.1; we stay on 0.6.x (`OD-T12`). | No change |
| CV-16 | Not re-run: needs a human sign-in | Rejection text taken from `cavos.md` (observed 2026-12-23). | Unverified here |
| Next.js 16.5.1 | `node_modules/next/dist/docs/app/getting-started/server-and-client-components.md` | `import 'server-only'` makes a client import a build-time error. | No change |
| Next.js `after` | `…/api-reference/functions/after.md`, `…/guides/background-jobs.md` | `after` is best-effort: not retried, lost on crash or `maxDuration`. | Yes: confirmation is not left to `after` (below) |

## 2. Decisions

| Topic | Decision | Why | Discarded |
| --- | --- | --- | --- |
| Client library | `@trustless-work/escrow-js@1.0.0-beta.4`, one `TrustlessWorkClient` with `timeoutMs` 15 s | `OD-T10`; the newest beta | React SDK (TW-SDK-7); no timeout |
| Missing endpoints | Our `fetch` in the adapter for approve-and-release (single), on-chain escrow, balances, deposits | The SDK has no method and hides its transport | Patching the SDK |
| Validation | Zod schema per answer, written from live answers; extra fields allowed, missing ones fail | SDK types lag (§1) | Trusting SDK types |
| Amounts | Read strings kept as strings; numbers → `toFixed(7)`, refused ≥ 10^8; writes `Number(decimal)` | TW-API-6; exact below 15 digits | `parseFloat` math |
| Errors | `EscrowServiceError { kind: rejected \| rate_limited \| timeout \| unavailable \| unexpected, code, status, traceId }` | Branch on `code` (TW-API-5) | Raw upstream bodies |
| Signed transaction check | `TransactionBuilder.fromXDR(xdr, Networks.TESTNET)`: refuse `FeeBumpTransaction`; hash equals stored `txHash`; source equals expected signer; one valid ed25519 signature of that signer over the hash; `timeBounds.maxTime` in the future | Constitution VII, TW-TX-1, TW-TX-6, TW-TX-7 | Trusting the client |
| Expiry | `expiresAt` = `timeBounds.maxTime` of the unsigned XDR, read at build | It is what the network enforces | A fixed 300 s |
| Write-ahead submit | Mark `SUBMITTED` with `submittedAt` **before** calling `send-transaction`, in a conditional update `WHERE status = 'BUILT'` | A crash or timeout after sending leaves `SUBMITTED`, never `BUILT`; the partial unique index allows one per order; a repeated submit updates zero rows (the only exception: the same hash after a 429, below) | Marking after the answer: a lost answer would allow a second build |
| Unknown result | `SUBMITTED` is resolved by **one** Stellar RPC `getTransaction(hash)`: `SUCCESS` → effect check; `FAILED` → `FAILED`; `NOT_FOUND` → `EXPIRED` **only if** in that same answer `latestLedgerCloseTime` > `maxTime` of the transaction **and** `oldestLedgerCloseTime` ≤ `submittedAt` (the node's window covers every ledger where it could land). Otherwise still confirming. Our clock never decides | A transaction can land only in a ledger closed before `maxTime`; a node that has ingested a later ledger and does not have it proves it never will. A lagging node keeps it `SUBMITTED`. A rebuild uses the next sequence number and could land after an old one, so nothing is rebuilt before | Our clock + margin: a lagging Horizon would declare a landed deploy or fund dead and allow a second escrow or deposit. Horizon root + hash: two requests, maybe two nodes |
| Outside RPC retention | `NOT_FOUND` with `oldestLedgerCloseTime` > `submittedAt` (more than about 7 days later): read Horizon root first, then `GET /transactions/{hash}`; `EXPIRED` only if `history_latest_ledger_closed_at` > `maxTime` and the hash is 404; found → as above | Rare (a page left for a week); Horizon keeps full history. Residual risk: two requests may hit two nodes; ingestion lag of days is not plausible | — |
| Answers of `send-transaction` | 2xx → stays `SUBMITTED`, ledger kept. **429** → not relayed (transport-level): stays `SUBMITTED` with `errorCode` `TOO_MANY_REQUESTS`; only a resend of the **same** signed XDR (same hash) is accepted, after `Retry-After` or 5 s, while `maxTime` has not passed; `submittedAt` becomes the moment of the accepted send. **Any other 4xx/5xx, timeout or network error** → `errorCode` = the Trustless Work code (or the error kind), kept also when the row ends; then one `getTransaction(hash)`: `SUCCESS` → landed; `FAILED` → `FAILED`; `NOT_FOUND` or RPC down → stays `SUBMITTED` for the resolution rule. **A refusal never ends a transaction**, whatever its code (amended after the #48 review) | The signer keeps a signed envelope that can become valid until `maxTime` (e.g. `STELLAR_TX_INSUFFICIENT_BALANCE` after a top-up, sent outside the app): ending it on a refusal would allow a rebuild and a second action. Resending the same hash cannot act twice (one sequence number). Live: Trustless Work refuses non-escrow operations with `STELLAR_TX_OP_NOT_ALLOWED`, a code no list had | `NOT_FOUND` + a "refused before the network" code → `FAILED` (the first version of this row) |
| What the seller sees after 429 | "Trustless Work is busy. We send the same approval again; no new approval needed", with the retries done by the page. If `maxTime` passes before an accepted send, the resolution rule expires it and the seller approves a new one. If the 15-minute window ends before an accepted send, the deposit was not sent in time and F-06's timeout applies | 15 minutes is many retries; the time bound (300 s) is the usual limit, not the window | Asking for a new approval on every 429 |
| What the seller sees after a refusal | The reason, chosen by `errorCode` (e.g. not enough balance), and that the approval stays "confirming": a new approval is possible once this one expires, within minutes (its `maxTime`). Nothing moves meanwhile | The envelope can still land until `maxTime`; offering a new approval before that could act twice | "Failed, try again" right away (the first version) |
| One open build | Build calls Trustless Work first, then in one DB transaction locks the order row (`SELECT … FOR UPDATE`), re-checks state and step; if a `BUILT` of the order is still alive it returns that one and discards the new build (never handed out); otherwise inserts | Never hold a lock while waiting for the network (007 research); after commit only one `BUILT` exists | A migration widening the index to `BUILT`: a buyer's unsigned build would block the seller for minutes in later features |
| Reuse a build | A `BUILT` is alive until the expiry rule of "Unknown result" says otherwise (RPC `getTransaction` of its hash: `NOT_FOUND`, `latestLedgerCloseTime` > `maxTime`, `oldestLedgerCloseTime` ≤ `builtAt`). Until then it is returned again, however little time is left; if it is found landed (the seller sent it outside the app, G-14) it is treated as submitted | The seller holds that XDR and could send it directly to Stellar; replacing it by our clock could give two escrows or a double deposit | Replace with < 60 s left |
| Hash resolution source | Stellar RPC `https://soroban-testnet.stellar.org` through `rpc.Server` of `@stellar/stellar-sdk`; Horizon only outside retention | One atomic answer (above) | — |
| Confirmation driver | The page calls the idempotent confirm route while a transaction is `SUBMITTED` (every 3 s); the same server function is exported for F-13 | Durable enough until F-13: any later open of the page resumes it | `after()`: best-effort, lost on crash |
| Deploy effect | Hash successful **and** on-chain read of the predicted `contractId` answers → create `Escrow` (reference only) | TW-TX-2; the read-model can lag | Trusting `send-transaction`'s `contractId` |
| Fund effect | Hash successful → `FUND` `CONFIRMED`, then deposit verification; pass → `moveOrder(DEPOSIT_VERIFIED, actor seller, escrowTransactionId)` | `moveOrder` already takes `submittedAt` as the moment (F-03) | A second transition path |
| Verification inputs | Read-model detail (`anomalies`, `type`, `contractVersion`, `snapshot.engagementId`, deposits, `lastLedgerSeq`), on-chain escrow (roles, amount, fee, trustline, milestone, dispute, released), on-chain balance | §7 asks chain-authoritative data for custody (`OD-T11`) | Read-model only |
| Pending vs failed | Pending: read-model 404, `lastLedgerSeq` below the fund ledger, seller deposits short while the fund is confirmed, on-chain 503. Failed: any configuration mismatch, anomalies, disputed or released | Lag must not look like fraud | One "failed" bucket |
| Recording a failed check | `AuditLog` entry `DEPOSIT_CHECK_FAILED` with the reason code, plus the structured log | Append-only, no migration; the reason is recomputed from the chain on every confirm | A new column |
| Next deposit step | Pure function over the order and its transactions: `DEPLOY` → `FUND` → `VERIFY`, or `WAIT` | Resume after reload, expiry or rejection (#49) | Client state |
| Wallet readiness | Reuse `readWallet` (Horizon) and `MINIMUM_XLM` = 5 | Same rule as onboarding | A second threshold |
| Escrow settings | Optional group, all or none, validated at startup; `ARBITER_WALLET_ADDRESS` joins the group check | Same as Cavos App ID; CI keeps placeholders | Required: a fresh clone would not start |
| Platform trustline | Read at order creation with the buyer's (Horizon) | escrow-integration §2, 007 clarification | At deploy only: the order would wait for nothing |
| Wallet command | `scripts/wallets-create.ts` run with `node` (type stripping, Node ≥ 22.18), Stellar SDK + friendbot; refuses unless `NEXT_PUBLIC_STELLAR_NETWORK=testnet` | Prints once, writes nothing | A route in the app |
| Escrow panel | `GET /api/orders/[id]/escrow` reads the detail each time; roles named by comparing addresses with the order and the platform settings | `OD-T19` | Caching |
| Links | Viewer `https://viewer.trustlesswork.com/<contractId>` (200 on 2026-12-24; reads v2, checked with both T008 escrows: it redirects to `/testnet/v2/<contractId>`); explorer from `src/helpers/stellar.helper.ts` | Existing helpers | — |
| Migration | None | §3 of `data-model.md` already has `Escrow`, `EscrowTransaction`, the `SUBMITTED` partial index | — |

## 3. Fee measurements (T008, before F-04 ships)

A script outside the app (`../reports/custody-adapter/harness/fee-spike.ts`) with throwaway testnet keypairs (seller, buyer,
platform, resolver, admin, arbiter): deploy with `amount` 1.0000001 and `platformFee` 1; fund 1.5000001 (0.5 excess);
approve-and-release by the seller; then `withdraw-remaining-funds` of the rest to the seller by the resolver. It records every
balance before and after, by Horizon. It runs with the platform wallet and settlement resolver created by T014 (read from `.env` without printing), so it also proves those wallets work in a real escrow (#47).

- **TW-FEE-5**: expected receiver 0.9870001, protocol 0.0030000, platform 0.0100000 (`calculateSettlement`). Any other result
  changes `src/domain/money.ts` before F-04 ships.
- **G-11**: does the seller get the whole remaining balance, or less fees? If fees apply, the excess return of F-05 (#71) charges
  them on money that is not principal: an owner question (BR-02).

Testnet USDC for the throwaway seller: friendbot XLM, a trustline and a `pathPaymentStrictSend` XLM → USDC on the testnet DEX (§1). The Circle faucet only if the path is gone.

### Results (2026-12-24, testnet)

Script `../reports/custody-fees/harness/fee-spike.ts`, through the app's adapter (`createTrustlessWorkAdapter`) for deploy,
fund, approve-and-release, send and reads; `withdraw-remaining-funds` through the SDK with the same configuration (the adapter
has no withdraw). Throwaway seller `GDZSKLQB…V576H` and buyer `GB7734Z3…RT4A`; platform wallet `GB7TQW4F…GNXEU` and settlement
resolver `GDJSTKZQ…YGPJ` from `.env` (#47); arbiter and admin as addresses only. Platform fee **1 %**: the API refused `1.5`
("platformFee must be an integer number", TW-API-7). The amounts of the plan (1.0000001) give whole fees and cannot tell rounding
rules apart; these do, for both fees (fee fraction above and below one half for each):

| Step | Hash | Protocol fee (exact) | Platform fee (exact) | To the receiver |
| --- | --- | --- | --- | --- |
| Escrow 1 `CDSLTSYK…VPDM3`: deploy 1.2340206 | `7cc570a1…370d` | — | — | — |
| fund 1.7340267 (0.5000061 excess) | `95751e2e…8957` | — | — | escrow 1.7340267 |
| approve-and-release (single-release REST) | `b8c83356…2d3d` | 0.0037020 (0.0037020618) | 0.0123402 (0.012340206) | buyer 1.2179784; escrow left 0.5000061 |
| withdraw-remaining-funds 0.5000061 → seller (resolver) | `3633eba8…2b61` | 0.0015000 (0.0015000183) | 0.0050000 (0.005000061) | seller 0.4935061; escrow 0 |
| Escrow 2 `CCCKFVGB…ZLPF`: deploy 2.3450061 | `518b9d11…b309` | — | — | — |
| fund 2.3450061 | `3870f8bb…167b` | — | — | escrow 2.3450061 |
| approve-and-release | `7bf79d18…06bc` | 0.0070350 (0.0070350183) | 0.0234500 (0.023450061) | buyer 2.3145211; escrow 0 |

Network fees in XLM, paid by the signer, apart from escrow fees: deploy 0.0181448, fund 0.0122908, approve-and-release 0.0021262,
withdraw 0.0017787 (settlement resolver).

- **TW-FEE-5**: every fee is rounded **down** on its own and the receiver gets the remainder, as `calculateSettlement`; up and
  half-up are refuted for both fees. `src/domain/money.ts` unchanged.
- **G-11 / TW-FEE-3**: `withdraw-remaining-funds` charges **both** fees, rounded down. Returning an excess to the seller (F-05
  #71) costs the seller 0.3 % + the platform fee of the excess: an owner question (BR-02).
- Single-release `approve-and-release-milestones` by REST works as documented: one transaction approved and released.
- The platform wallet and settlement resolver of #47 work in real escrows (platform received fees; resolver signed withdraw).
- Real build and send answers match the shapes of the adapter; the deploy send answer carries the **on-chain** escrow
  (`contractBaseId`, `signer`, number amounts), not the read-model summary. Fixtures updated.
