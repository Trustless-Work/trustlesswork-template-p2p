# Trustless Work v2 — Platform Reference

What Trustless Work (TW) Core API **v2** is and how it behaves: roles, actions, reads,
webhooks, JS SDK, fees and errors. This file holds **platform facts only**. How this
P2P app uses them lives in [`escrow-integration.md`](../engineering/escrow-integration.md).

Verified against the official docs through the Trustless Work docs MCP on **2026-12-23**;
SDK, reads and errors re-checked against `@trustless-work/escrow-js@1.0.0-beta.4` and live
read-only calls to the beta API on **2026-12-24** (`specs/008-custody/research.md` §1).
v2 is **beta**: re-verify any fact you depend on before `/speckit.plan`, and record
changes here with the date. Facts are cited as `TW-<area>-<n>` from specs and plans.

Primary sources: [Developer guide](https://docs.trustlesswork.com/trustless-work/v2-en/introduction/developer-resources) ·
[REST intro](https://docs.trustlesswork.com/trustless-work/v2-en/api-rest/introduction) ·
[Roles](https://docs.trustlesswork.com/trustless-work/v2-en/introduction/technology-overview/roles-in-trustless-work) ·
[Lifecycle](https://docs.trustlesswork.com/trustless-work/v2-en/introduction/technology-overview/escrow-lifecycle) ·
[Webhooks](https://docs.trustlesswork.com/trustless-work/v2-en/webhooks/webhooks) ·
[JS SDK](https://docs.trustlesswork.com/trustless-work/v2-en/escrow-js-sdk/getting-started) ·
[Errors](https://docs.trustlesswork.com/trustless-work/v2-en/api-rest/errors).

## 1. Environment

| ID | Fact |
| --- | --- |
| TW-ENV-1 | Core API v2 is **beta, Stellar Testnet only, not audited**. Host: `https://beta.api.trustlesswork.com`. |
| TW-ENV-2 | v1 hosts (`api.trustlesswork.com`, `dev.api.trustlesswork.com`) are a different API: credentials, read endpoints and error shapes differ. **Never mix v1 and v2.** |
| TW-ENV-3 | Escrow families: **single-release** (one payout of the whole amount) and **multi-release** (per-milestone payouts). Each has a v1 and v2 contract flavor; new integrations use **v2**. |
| TW-ENV-4 | Escrows are Soroban smart contracts on Stellar, identified by their contract address `contractId` (`C…`). |
| TW-ENV-5 | Testnet USDC issuer: `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`. USDC comes from Circle's testnet faucet after the trustline exists. |
| TW-ENV-6 | Every account that **sends or receives** the escrow asset needs a **trustline** for it. A missing receiver trustline fails at build time (`ESCROW_RECEIVER_TRUSTLINE_MISSING`). A funder without balance fails at build time too: `409 ESCROW_INSUFFICIENT_FUNDS_FOR_FUNDING` (checked 2026-12-23). |

## 2. Authentication and conventions

| ID | Fact |
| --- | --- |
| TW-API-1 | Auth: `x-api-key: <id>.<secret>` (API key from the [Backoffice](https://backoffice.trustlesswork.com), per network) **or** `Authorization: Bearer <jwt>` (wallet session). Missing credential → `401 AUTH_CREDENTIAL_MISSING`. |
| TW-API-2 | **API key ≠ escrow authority.** The key authenticates the platform to the API; only the wallet holding an escrow role can authorize that role's action. The contract is the final authority. |
| TW-API-3 | **The API never signs.** Every write is a three-step loop (§4). |
| TW-API-4 | Optional attribution headers: `X-TW-Platform: <platformId>` (numeric string) and `X-TW-Subject: <subjectId>` (end-user subject of that platform). Reads can filter by both. |
| TW-API-5 | Errors are RFC 9457 Problem Details: `type`, `title`, `status`, `code`, `detail`, `instance`, `traceId`, optional `extensions`. **Branch on `code`** (stable), never on `detail`. Keep `traceId` for support. |
| TW-API-6 | Read-model amounts are **decimal strings** in token units (`"250.5"`). **On-chain reads** (on-chain escrow, `escrow-balances`) send **JSON numbers** (`"balance": 1`). Write payloads take **numbers** in token units (`250.5`). |
| TW-API-7 | `platformFee` is a **percent** in the API (`1` = 1 %) and **basis points** on-chain. **The deploy endpoint accepts only whole percents**: `1.5` answers `400 BAD_REQUEST` "platformFee must be an integer number" (testnet, 2026-12-24). |
| TW-API-8 | Lists use keyset pagination: `{ data, hasMore, nextCursor }`, `limit` 1–200 (default 50), opaque `cursor`. |
| TW-API-9 | Rate limiting surfaces as `429 TOO_MANY_REQUESTS`, "transport-level": the request was not processed. v2 publishes **no numeric limit** (the 50 req/60 s figure is v1 only) and documents **no `Retry-After` header** ("back off and retry after a delay", checked 2026-12-24). |

## 3. Roles

An escrow's `roles` object. Lists hold **up to 5 addresses, no duplicates**.

| Role | Cardinality | Signs | May open a dispute | Notes |
| --- | --- | --- | --- | --- |
| `serviceProviders` | list | `change-milestone-status` | Yes | Reports progress and evidence. Status is a signal, never an approval. |
| `approvers` | list | `approve-milestones` | Yes | Each approver counts **once** per milestone; a milestone is approved when `approvalsTarget` distinct approvers sign. Approval **cannot be undone** and moves no funds. |
| `releaseSigners` | list | `release-funds` | Yes | Releases only when every milestone is approved and no dispute is open. |
| `approvers` ∩ `releaseSigners` | — | `approve-and-release-milestones` | Yes | One wallet in **both** lists approves and releases in **one atomic transaction**. |
| `disputeResolvers` | list | `resolve-dispute`, `withdraw-remaining-funds` | **No** | Decides distributions. **Cannot overlap with any other role.** |
| `receiver` | single | — | Yes (over its own funds) | Final beneficiary of a normal release. |
| `platform` | single | `dispute` | Yes | Receives the platform fee. Not the admin. |
| `admin` | single | `update`, `manage-milestones`, `extend-ttl` | — | Configuration only. **Must be distinct from every other role** (contract error `ESCROW_ADMIN_ADDRESS_OVERLAPS_WITH_OTHER_ROLE`). |
| `observers` | list (optional) | — | No | Read-only, no on-chain authority. |
| Funder | not a role | `fund` | — | **Any wallet** with the asset and trustline can fund; funding grants no authority. |

| ID | Separation fact |
| --- | --- |
| TW-ROLE-1 | `admin` must differ from every other role (enforced by the contract). Older guide pages suggest admin and platform may share an address; the v2 deploy schema and contract errors say otherwise. **Treat them as distinct.** |
| TW-ROLE-2 | `disputeResolvers` cannot overlap with any other role (`ESCROW_DISPUTE_RESOLVER_OVERLAPS_WITH_OTHER_ROLE`). |
| TW-ROLE-3 | A dispute can be opened by any role **except** a dispute resolver (`ESCROW_DISPUTE_RESOLVER_CANNOT_DISPUTE`). |
| TW-ROLE-4 | The `signer` of `deploy` is a payload field separate from `roles`. The docs do not confirm that a wallet outside every role may deploy; use a wallet that holds a role. |
| TW-ROLE-5 | The resolver chooses distribution addresses freely: the contract does **not** restrict them to escrow parties. A resolver key can therefore send disputed funds anywhere. |

## 4. Write loop

```
1. BUILD   POST /escrow/single-release/v2/<action>   → { unsignedXdr, txHash, contractId? }
2. SIGN    wallet holding the role signs unsignedXdr  → signedXdr
3. SUBMIT  POST /stellar/send-transaction { signedXdr }
```

| ID | Fact |
| --- | --- |
| TW-TX-1 | Sign the XDR **exactly as returned**: `txHash` matches the executed transaction only then. Re-preparing (re-simulating) it changes the hash. |
| TW-TX-2 | `deploy` returns the future `contractId` **upfront** (the service generates the salt). It is stable even if the wallet re-prepares the transaction; use it for correlation. |
| TW-TX-3 | `send-transaction` has three mutually exclusive responses (the docs give no example bodies; seen on testnet 2026-12-24: the deploy answer's `escrow` is the **on-chain** shape, with `contractBaseId`, `signer` and number amounts, and plain calls carry a human `message` such as "The escrow has been funded."). Branch on `code` when present, else on `contractId`: plain call → `{ txHash, ledger, code: "STELLAR_TX_SUBMITTED", message }` · deploy success → `{ txHash, ledger, contractId, escrow }` · deploy with lagging indexer → `{ txHash, ledger, code: "STELLAR_TX_SUBMITTED_INDEXER_LAGGING", message }` (the transaction **is** on the ledger; poll reads). |
| TW-TX-4 | A rejected build (business rule or contract precondition found by simulation) returns `4xx` with the on-chain error in `code`; nothing is charged beyond the failed simulation. |
| TW-TX-5 | Archived contract state returns `409 STELLAR_STATE_ARCHIVED` with a `restoreXdr`: sign and submit the restore **alone**, then retry. |
| TW-TX-6 | **Fee-bump envelopes are rejected** by `send-transaction` (`422 STELLAR_TX_FEE_BUMP_REJECTED`): submit the inner transaction as built. The signer is the source account and pays the network fee in XLM (`STELLAR_TX_INSUFFICIENT_BALANCE`, `STELLAR_TX_NO_SOURCE_ACCOUNT`). |
| TW-TX-7 | Unsigned transactions are **short-lived**. Submitting after the time bound fails with `422 STELLAR_TX_TOO_LATE`: rebuild and sign again. |
| TW-TX-8 | **No Trustless Work endpoint looks a transaction up by hash.** The docs point to Stellar RPC `getTransaction(txHash)`; Horizon `GET /transactions/{hash}` also answers (404 when unknown). Checked 2026-12-24. |
| TW-TX-9 | `send-transaction` errors: `STELLAR_TX_BAD_SEQ` 409, `STELLAR_TX_TOO_LATE` 422, `STELLAR_TX_OPERATION_FAILED` 422 (applied, operations failed), `STELLAR_TX_FAILED` 500, `STELLAR_TX_INTERNAL_ERROR` 503, `STELLAR_HORIZON_UNREACHABLE`/`UNMAPPED` 500, `STELLAR_RPC_TIMEOUT` 500. Refused before the network (422): `STELLAR_INVALID_SIGNED_XDR`, `STELLAR_TX_UNPARSEABLE`, `STELLAR_TX_FEE_BUMP_REJECTED`, `STELLAR_TX_TOO_EARLY`, `STELLAR_TX_BAD_AUTH`, `STELLAR_TX_BAD_AUTH_EXTRA`, `STELLAR_TX_INSUFFICIENT_FEE`, `STELLAR_TX_INSUFFICIENT_BALANCE`, `STELLAR_TX_NO_SOURCE_ACCOUNT`. No duplicate-submission code is documented. Measured on testnet (2026-12-25, F-05 #70): sending the same signed approve-and-release again, after it landed, answered `200` `STELLAR_TX_SUBMITTED`, not `ESCROW_ALREADY_RELEASED` (that code comes from a **build** on a released escrow): a send's answer proves nothing; only the hash lookup does (TW-TX-8). |

## 5. Actions — single-release v2

Base path `/escrow/single-release/v2`. All return `{ unsignedXdr, txHash }` unless noted.

| Action | Method & path | Signer (payload field) | Payload | Preconditions | Webhook event |
| --- | --- | --- | --- | --- | --- |
| Deploy | `POST /deploy` | `signer` | `engagementId`, `title`, `description`, `roles`, `amount`, `platformFee`, `trustline` (`contractId` **or** `symbol` + `address`; the SDK type requires `{ contractId, symbol }`; Testnet USDC SAC `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`), optional `milestones[]` (`description`, `status` default `pending`, `approvalsTarget` default 1, ≤ `approvers.length`; max 50) | Role rules (§3). Returns `contractId` too. | `escrow.initialized` |
| Fund | `POST /fund` | `signer` (any wallet) | `contractId`, `amount` (> 0) | Funder trustline and balance (checked on-chain). Partial and repeated funding allowed. | `escrow.funded` + `escrow.deposited` (same `txHash`) |
| Change milestone status | `POST /change-milestone-status` | `serviceProvider` | `contractId`, `updates[]` (≤ 50): `index`, `newStatus` (opaque string, ≤ 50 chars), optional `newEvidence` (≤ 500 chars, kept if absent); longer → `400 BAD_REQUEST` | Signer in `serviceProviders`. On a released or resolved escrow the build fails simulation (`503 STELLAR_SIMULATION_FAILED`, contract codes 16 and 17; beta, 2026-12-25). | `escrow.milestone_status_changed` |
| Approve milestones | `POST /approve-milestones` | `approver` | `contractId`, `milestoneIndexes[]` (no repeats) | Signer in `approvers`. | `escrow.milestone_approved` |
| Release funds | `POST /release-funds` | `releaseSigner` | `contractId` | Every milestone reached its `approvalsTarget`; no open dispute; not released. Fees deducted on-chain; receiver gets the net amount. | `escrow.released` |
| Approve and release | `POST /approve-and-release-milestones` | `signer` | `contractId`, `signer`, `milestoneIndexes[]` | Signer in **both** `approvers` and `releaseSigners` (else `403 ESCROW_SIGNER_MUST_BE_APPROVER_AND_RELEASE_SIGNER`); after the batch every milestone is approved (else `ESCROW_NOT_COMPLETED`). Atomic. | `escrow.milestone_approved`, `escrow.released` |
| Dispute | `POST /dispute` | `signer` | `contractId`, `reason` (required, ≤ 500 chars, stored on-chain) | Signer holds any role except resolver; not already disputed or released. Freezes release and withdrawals. | `escrow.disputed` |
| Resolve dispute | `POST /resolve-dispute` | `disputeResolver` | `contractId`, `distributions[]`: `{ address, amount }` or `{ crossChain: { destinationDomain, recipientAddress }, amount }` (≤ 5 cross-chain) | Escrow in dispute. **Sum of amounts = escrow balance** (`ESCROW_DISTRIBUTIONS_MUST_EQUAL_BALANCE`). Fees settled on-chain. **Terminal**: normal release is no longer possible. | `escrow.dispute_resolved` |
| Withdraw remaining funds | `POST /withdraw-remaining-funds` | `disputeResolver` | `contractId`, `distributions[]` (same shape) | Only **after** release or resolution; blocked while disputed. Sum = remaining balance. **Not a pre-settlement refund.** Fee behavior undocumented (both fees apply, TW-FEE-3). The built call is `withdraw_remaining_funds(dispute_resolver, trustless_work_address, distributions)`, `distributions` a map address → `i128` stroops (decoded from testnet tx `3633eba8…2b61`). | `escrow.withdrawn` |
| Update | `PUT /update` | `admin` | `contractId`, `escrow` = **full replacement** (`engagementId`, `title`, `description`, `amount`, `platformFee`, `roles`, `milestones` (required but ignored), `trustline`) | `admin` = on-chain `roles.admin`. Key roles and economics are restricted after funding (field rules undocumented); rejection → `422`. | `escrow.updated` |
| Manage milestones | `POST /manage-milestones` | `admin` | `contractId`, `newMilestones[]` and/or `milestoneUpdates[]` (`index`, `newDescription` ≤ 500) | **Balance must be zero** (`ESCROW_MILESTONE_UPDATE_NOT_ALLOWED_WITH_FUNDS`). Cannot change an existing `approvalsTarget`. | `escrow.milestones_managed` |
| Extend TTL | `POST /extend-ttl` | `admin` | `contractId`, `ledgersToExtend` (u32; 1 ledger ≈ 5 s) | Keeps contract storage alive. | `escrow.ttl_extended` |
| Submit | `POST /stellar/send-transaction` | — | `signedXdr` | See TW-TX-3. | — |

Multi-release v2 adds per-milestone `release-funds` and `dispute-milestones`; it is not
used by this app.

| ID | Lifecycle fact |
| --- | --- |
| TW-LC-1 | **Configure first, fund second.** After funding, key roles and economic terms are restricted and milestones cannot be managed. |
| TW-LC-2 | **Status ≠ approval ≠ dispute ≠ release.** Each is a separate on-chain fact. |
| TW-LC-3 | There is **no on-chain timeout, auto-release or auto-refund**. |
| TW-LC-4 | There is **no refund to the funder without a dispute**: returning funds before settlement means `dispute` → `resolve-dispute`. |
| TW-LC-5 | Over-funding is possible. A normal release pays the configured `amount`; the excess is recovered after settlement with `withdraw-remaining-funds`. |
| TW-LC-6 | Approvals are not reset by a dispute or its resolution. |
| TW-LC-7 | After `resolve-dispute` the on-chain escrow reads `dispute.isDisputed: false` and `dispute.resolved: true` for good; `released` stays `false`. `fund` is accepted on a disputed and on a resolved escrow. A resolve whose distribution no longer equals the balance lands as a failed transaction (contract error `#17`, `STELLAR_TX_OPERATION_FAILED`) and still costs its network fee. The built call is `resolve_dispute(dispute_resolver, trustless_work_address, distributions)`; `dispute` builds `dispute_escrow(signer, reason)`. Measured on testnet 2027-01-01 (`specs/012-cancellation-time-limits/research.md`). |

## 6. Reads

Reads hit an **eventually consistent read-model** fed from chain events (usually within
seconds). The chain is authoritative. v1's `indexer/update-from-txHash` and
`validateOnChain` are gone: nothing replaces them; poll briefly instead.

| Read | Path | Notes |
| --- | --- | --- |
| List escrows | `GET /escrows` | Filters (AND): `scope` (`mine` default, `all`), `status`, `type`, `contractVersion` (`v2` default), `engagementId`, `participant` (`G…`), `role`, `contractIds` (1–50), `platformId`, `subjectId`, `createdAfter`, `createdBefore`. Options: `limit`, `cursor`, `sort` (`createdAt`/`updatedAt`), `order`, `includeSnapshot`. |
| Escrow detail | `GET /escrows/{contractId}` | `{ escrow, events, eventsHasMore, deposits, depositsHasMore, depositsTotal }`: first 200 `events` (oldest first), up to 200 `deposits` (newest first). `404 ESCROW_NOT_FOUND` right after deploy means "not indexed yet"; a malformed id is `400 BAD_REQUEST`. |
| Batch detail | `GET /escrows/details?contractIds=…` | 1–50; unknown ids silently absent. |
| Events | `GET /escrows/{contractId}/events` | Keyset, `order` `asc` (default) or `desc`. Catch-up source after missed webhooks. |
| Deposits | `GET /escrows/{contractId}/deposits` | Full fund trail, keyset (`{ data, hasMore, nextCursor }`). |
| Milestones | `GET /escrows/{contractId}/milestones`, `GET /escrows/milestones?contractIds=…` | |
| Financial | `GET /escrows/financial?contractIds=…` | Balances, 1–50. |
| On-chain escrow | `GET /escrow/single-release/v2/{contractId}` | Calls `get_escrow` on the contract: **chain-authoritative** for settlement checks (approvals, dispute and released flags). Amounts are numbers; `platformFee` is a percent; `trustline` is `{ address, contractId, symbol }`, the first two both the SAC id; milestones carry `approvals: { target, approvalCount, approvedBy }` (**not** `approvalsTarget`); also `contractBaseId`, `receiverMemo`. Its `balance` field is always `0`. A contract that is not an escrow answers `503 STELLAR_UNKNOWN_CONTRACT_METHOD`: unavailability, not proof. |
| On-chain balances | `GET /escrow/single-release/v2/escrow-balances?addresses=…` | Chain-authoritative token balances, up to 20 escrows per request: `[{ address, balance, decimals }]`, `balance` a number. |
| GraphQL | `POST /graphql` | Same filters as REST list. |
| Escrow viewer | `https://viewer.trustlesswork.com/<contractId>` | A web page, not the API. **It reads v2 escrows:** it redirects to `/testnet/v2/<contractId>` and shows version, status, amount, balance, roles, milestones with approvals, and events (checked 2026-12-24 with two released v2 testnet escrows). |

Read-model fields worth checking:

| Field | Meaning |
| --- | --- |
| `status` | Derived: `active`, `released`, `disputed`. |
| `amount` / `balance` | Configured amount; projected balance (deposited − withdrawn). |
| `asset` | `name`, `address`, `contractId`, `decimals`, `resolved` — while `resolved` is `false`, `decimals` is a 7-decimal fallback. |
| `anomalies` | TW invariant violations. The factory is public, so escrows can be deployed outside the API with trap parameters. **Non-empty = not a compliant TW escrow.** |
| `lastLedgerSeq` | Highest ledger applied; use it to discard stale data. |
| `snapshot` | Full contract state (camelCase; `platformFee` as a percent string, `"1"`; `engagementId`, `roles`, `milestones` with `approvals.target`; `trustline` is `{ address: <SAC id> }`). |
| Deposit row | `fromAddress`, `amount`, `assetInfo` (object, not the SDK's `asset` string), `txHash`, `ledgerSeq` (numeric string), `ledgerClosedAt`. |

## 7. Webhooks

Source: [Introduction](https://docs.trustlesswork.com/trustless-work/v2-en/webhooks/webhooks) ·
[Events](https://docs.trustlesswork.com/trustless-work/v2-en/webhooks/events) ·
[Reliable processing](https://docs.trustlesswork.com/trustless-work/v2-en/webhooks/reliable-processing).

| ID | Fact |
| --- | --- |
| TW-WH-1 | Registered in the **Backoffice** (Webhooks → Add endpoint) with a **public HTTPS** URL, a network and an event filter. No registration API is documented. Registering does not call the URL. |
| TW-WH-2 | The signing secret starts with `whsec_`, is shown **once**, and is a server-only secret. |
| TW-WH-3 | Only escrows **deployed with the platform's API key** emit to its endpoints, and only for the endpoint's network and filter. Foreign-asset transfers emit nothing. |
| TW-WH-4 | Signing follows [Standard Webhooks](https://www.standardwebhooks.com/). Headers `webhook-id`, `webhook-timestamp`, `webhook-signature` (`v1,<base64>`, space-separated when several). Signature = HMAC-SHA256 over `{webhook-id}.{webhook-timestamp}.{rawBody}` keyed with the base64-decoded secret after `whsec_`. Verify on the **raw body before parsing**, compare in constant time, reject timestamps more than **5 minutes** off. |
| TW-WH-5 | Rotation: for **24 h** after a rotation, deliveries carry signatures for both secrets. Replace the secret within that window. |
| TW-WH-6 | Delivery is **at least once** and **out of order**. Dedupe on the envelope `id` (retries reuse it) with a unique constraint. Order by `(ledgerSeq, txIndex, eventIndex)`, or accept `data.escrow` only if its `lastLedgerSeq` ≥ the stored one. |
| TW-WH-7 | Respond `2xx` fast. Failure = non-`2xx` or > 15 s. Retries at 1 m, 5 m, 30 m, 2 h, 12 h, 24 h, 24 h. `429`/`503` honor `Retry-After`; `410` disables the endpoint. An endpoint failing for days is disabled and **missed events are not replayed**: catch up with `GET /escrows/{id}/events`. |
| TW-WH-8 | Unknown event types may appear: ignore them and return `2xx`. |
| TW-WH-9 | One contract funding emits `escrow.funded` **and** `escrow.deposited` (different ids, same `txHash`); a direct token transfer emits only `escrow.deposited`. For balances use `escrow.deposited` and read `data.escrow.balance`; never sum event amounts. |
| TW-WH-10 | `data.escrow` is the escrow state **at delivery time**, not at event time, and may be `null`. |

Details checked on 2026-12-24 for F-13 (`specs/010-webhooks/research.md` §1):

- `webhook-timestamp` is an integer of Unix **seconds**. Items of other versions (`v1a`, `v2a`) are not sent and are
  skipped.
- No size limit is documented. The largest escrow object seen is 5.8 KB; the receiver caps bodies at **64 KiB** (`413`).
- Trustless Work's own verification sample uses only `node:crypto` (`createHmac`, `timingSafeEqual`). The receiver does the
  same, pinned by the published Standard Webhooks test vector (`src/lib/webhooks/standard-webhooks.test.ts`).
- Its test script expects `204` for a new event, a `2xx` for a resend of the same id, and `401` for a wrong secret.

A signed test event can be sent locally without an escrow or a registered URL:
[Test and troubleshoot](https://docs.trustlesswork.com/trustless-work/v2-en/webhooks/testing).

Event types: `escrow.initialized`, `escrow.funded`, `escrow.deposited`, `escrow.updated`,
`escrow.milestone_status_changed`, `escrow.milestone_approved`, `escrow.milestones_managed`,
`escrow.released`, `escrow.disputed`, `escrow.dispute_resolved`, `escrow.withdrawn`,
`escrow.ttl_extended`.

```json
{
  "id": "5e9c4b1f-…",
  "type": "escrow.deposited",
  "timestamp": "2026-12-07T15:04:05.000Z",
  "data": {
    "network": "testnet",
    "contractId": "CB3K…",
    "platformId": "8c1d…",
    "rawKind": "token_transfer",
    "sourceType": "deposit",
    "txHash": "91f0…",
    "ledgerSeq": 123456,
    "txIndex": 4,
    "eventIndex": 0,
    "escrow": {
      "type": "single-release",
      "contractVersion": "v2",
      "status": "active",
      "anomalies": [],
      "amount": "250.5",
      "balance": "250.5",
      "asset": { "name": "USDC", "contractId": "CBIE…", "decimals": 7, "resolved": true },
      "lastLedgerSeq": "123456",
      "snapshot": { "engagementId": "ORDER-1042", "milestones": [{ "description": "…", "status": "pending" }] }
    }
  }
}
```

## 8. JS SDK — `@trustless-work/escrow-js@1.0.0-beta.4`

Source: [Getting started](https://docs.trustlesswork.com/trustless-work/v2-en/escrow-js-sdk/getting-started) ·
[Escrows](https://docs.trustlesswork.com/trustless-work/v2-en/escrow-js-sdk/escrows) ·
[Errors](https://docs.trustlesswork.com/trustless-work/v2-en/escrow-js-sdk/errors).

| ID | Fact |
| --- | --- |
| TW-SDK-1 | Framework-agnostic, zero dependencies, native `fetch`, Node ≥ 18. Entry points: root, `/rest`, `/graphql`, `/types`. Out of scope: auth, users, platforms, wallets, signing. |
| TW-SDK-2 | `new TrustlessWorkClient({ baseURL, apiKey?, getAccessToken?, defaultHeaders?, fetch?, timeoutMs? })`. `baseURL`: `development` (beta v2), `mainNet`, or any URL; in 1.0.0-beta.4 **both constants are `https://beta.api.trustlesswork.com`**. **No default timeout**: without `timeoutMs` a request never aborts; with it, a timeout throws a `DOMException` `TimeoutError` that `toTrustlessWorkError()` returns unchanged. Errors carry no response headers (`Retry-After` is lost unless a custom `fetch` reads it). Module-level alternative: `configureTrustlessWork()` + `escrowRest()` / `escrowGraphql()`. |
| TW-SDK-8 | Versions (2026-12-24): dist-tag `beta` = `1.0.0-beta.4` (published 2026-12-09), `latest` = `1.0.0-beta.1` (older). Pin the exact version, no caret. |
| TW-SDK-3 | Build methods take `type: "single-release" \| "multi-release"`: `deployEscrow(payload, type, { platformId?, subjectId? }?)` → `{ unsignedXdr, txHash, contractId }`; `fundEscrow`, `changeMilestoneStatus`, `approveMilestones`, `releaseFunds`, `startDispute`, `resolveDispute`, `withdrawRemainingFunds`, `updateEscrow`, `manageMilestones` → `{ unsignedXdr, txHash }`. |
| TW-SDK-4 | `approveAndReleaseMilestones(payload)` **always calls the multi-release path** (checked in 1.0.0-beta.4 `dist/index.js`), although the REST API exposes `POST /escrow/single-release/v2/approve-and-release-milestones`. |
| TW-SDK-5 | Reads: `listEscrows`, `getEscrow(contractId)` (the read-model detail), `getEscrowDetails`, `listEscrowEvents`, `getEscrowsFinancial`, `getEscrowMilestones`, `getEscrowsMilestones`; GraphQL `client.graphql.getEscrow`, `client.graphql.listEscrows`. Submit: `sendTransaction(signedXdr)`. **No method** for the on-chain escrow, `escrow-balances` or `/escrows/{id}/deposits`, and the transport is private. SDK types lag the API (no `contractVersion`, `anomalies`, `asset.decimals`, `eventsHasMore`, `depositsHasMore`, `depositsTotal`; deposits typed with `asset: string`). |
| TW-SDK-6 | Errors: `TrustlessWorkApiError` (`status`, `code`, `detail`, `traceId`, `type`, `title`, `instance`, `extensions`, `isEscrowError()`, `asEscrowProblem()`), `TrustlessWorkNetworkError` (`status`, `body`). Catch as `unknown`, normalize with `toTrustlessWorkError()`; `formatApiErrorMessage()` for display. |
| TW-SDK-7 | The React SDK `@trustless-work/escrow` (`TrustlessWorkConfig`, `useEscrowRest`, `useEscrowGraphql`) is configured in the browser and its docs use `NEXT_PUBLIC_API_KEY`, which **exposes the API key**. |

## 9. Fees

| ID | Fact |
| --- | --- |
| TW-FEE-1 | Trustless Work protocol fee: **0.3 %**. |
| TW-FEE-2 | `platformFee`: optional percent set at deploy, paid to `roles.platform`. |
| TW-FEE-3 | Both fees are deducted **on-chain on release, on dispute resolution and on `withdraw-remaining-funds`**. The last one is undocumented and was measured on testnet (2026-12-24, `specs/008-custody/research.md` §3): withdrawing 0.5000061 USDC to one address paid 0.0015000 protocol fee and 0.0050000 platform fee, and the address got 0.4935061. The protocol fee goes to `GDDL743M3SOW6GN4HOAKU5ACA7QN36ERFBXNHY5BS7HOR2DPOSGMRCYF` on testnet; the platform fee to `roles.platform`. Measured again on 2026-12-25 (F-05 #71, tx `505caeeb…4283f`): an excess of 0.0500000 gave the seller 0.0493500, protocol 0.0001500, platform 0.0005000 (1 %), escrow balance 0. |
| TW-FEE-4 | Ceiling: the API rejects platform + protocol fee > 100 % (`PLATFORM_FEE_TOO_HIGH`); the contract rejects `platformFee` > 99 % (`ESCROW_PLATFORM_FEE_TOO_HIGH`). |
| TW-FEE-5 | The contract calculates each fee as `amount × basis points / 10000` in integer units (7 decimals), rounded **down** separately, and the receiver gets the remainder. First read in the public **v1** source; **verified on v2 testnet on 2026-12-24** with amounts whose fee fractions tell down, up and half-up apart for both fees (research §3): for example 1.2340206 USDC gave protocol 0.0037020 (exact 0.00370206**18**), platform 0.0123402 (exact 0.0123402**06**) and receiver 1.2179784. `src/domain/money.ts` matches every measured case. |

## 10. Errors to handle

| Code | HTTP | Meaning |
| --- | --- | --- |
| `AUTH_CREDENTIAL_MISSING` / `AUTH_INVALID_CREDENTIAL` / `AUTH_INVALID_FORMAT` | 401 | API key missing, wrong, revoked or malformed. |
| `AUTH_INSUFFICIENT_ROLE` | 403 | Key lacks permission for the operation. |
| `TOO_MANY_REQUESTS` | 429 | Rate limited; back off. |
| `ESCROW_ONLY_RELEASE_SIGNER_CAN_RELEASE` | 403 | Signer is not a release signer. |
| `ESCROW_UNAUTHORIZED_APPROVER` | 403 | Signer is not an approver. |
| `ESCROW_SIGNER_MUST_BE_APPROVER_AND_RELEASE_SIGNER` | 403 | Approve-and-release by a wallet missing one of the two roles. |
| `ESCROW_DISPUTE_RESOLVER_CANNOT_DISPUTE` | 403 | Resolver tried to open a dispute. |
| `ESCROW_ALREADY_RELEASED` | 409 | Already released (beta: returned when building approve-and-release on a released escrow). |
| `ESCROW_ALREADY_IN_DISPUTE` | 409 | Already disputed. |
| `ESCROW_NOT_COMPLETED` | 409 | A milestone is not approved. |
| `ESCROW_INSUFFICIENT_FUNDS_FOR_FUNDING` / `TOKEN_BALANCE_INSUFFICIENT` | 409 | Funder balance too low. |
| `ESCROW_BALANCE_NOT_ENOUGH_TO_SEND_EARNINGS` | 409 | Escrow balance below the amount to release. |
| `ESCROW_DISTRIBUTIONS_MUST_EQUAL_BALANCE` | 422 | Distributions ≠ balance. |
| `ESCROW_ADMIN_ADDRESS_OVERLAPS_WITH_OTHER_ROLE` / `ESCROW_DISPUTE_RESOLVER_OVERLAPS_WITH_OTHER_ROLE` / `ESCROW_DUPLICATE_ADDRESS_IN_ROLE` | 422 | Role configuration invalid. |
| `ESCROW_PLATFORM_FEE_TOO_HIGH` / `PLATFORM_FEE_TOO_HIGH` | 422 | Fee ceiling. |
| `ESCROW_RECEIVER_TRUSTLINE_MISSING` | 422 | Receiver has no trustline for the asset. |
| `ESCROW_MILESTONE_UPDATE_NOT_ALLOWED_WITH_FUNDS` | 409/422 | Milestones managed while funded. |
| `STELLAR_TX_FEE_BUMP_REJECTED` | 422 | Fee-bump envelope submitted. |
| `STELLAR_TX_TOO_LATE` | 422 | Time bound expired; rebuild. |
| `STELLAR_TX_INSUFFICIENT_BALANCE` / `STELLAR_TX_NO_SOURCE_ACCOUNT` | — | Signer has no XLM or no account. |
| `STELLAR_STATE_ARCHIVED` | 409 | Restore with `restoreXdr`, then retry. |
| `STELLAR_SIMULATION_FAILED` | 503 | The contract refused the call in simulation (`contractCode` in the body); seen for a status change on a settled escrow. |
| `ESCROW_NOT_IN_DISPUTE` | 409 | Resolve built on an escrow not disputed (also after a resolve or a release). Measured 2027-01-01. |
| `ESCROW_ALREADY_RESOLVED` | 409 | Dispute built on a resolved escrow. Measured 2027-01-01. |
| `ESCROW_OPENED_FOR_DISPUTE_RESOLUTION` | 409 | Approve-and-release built on a disputed escrow. Measured 2027-01-01. |
| `ESCROW_AMOUNTS_TO_TRANSFER_SHOULD_BE_POSITIVE` | 422 | A distribution of 0 (a resolve at balance 0); an empty list is `400 BAD_REQUEST`. Measured 2027-01-01. |

The full catalog lives in the [errors reference](https://docs.trustlesswork.com/trustless-work/v2-en/api-rest/errors).
