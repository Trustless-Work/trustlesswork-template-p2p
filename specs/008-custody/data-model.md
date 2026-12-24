# Data model: Custody (F-04)

**No migration.** `Escrow`, `EscrowTransaction` and the partial unique index `escrow_tx_one_in_flight` (one `SUBMITTED` per
order) exist since F-09 (`docs/engineering/data-model.md` §5, §6). No issue of this feature owns a migration; a developer who
believes one is needed goes back to this file first.

## What F-04 writes

| Table | When | Columns |
| --- | --- | --- |
| `EscrowTransaction` | Build (#48) | `orderId`, `action` (`DEPLOY` or `FUND`), `status` `BUILT`, `signerRole` `SELLER`, `signerAddress`, `requestedById`, `txHash`, `unsignedXdr`, `contractId` (predicted at deploy, known at fund), `escrowId` (fund), `requestId`, `expiresAt` = XDR `maxTime` |
| `EscrowTransaction` | Submit (#48) | `status` `SUBMITTED`, `submittedAt`, **before** sending; then `ledgerSeq` from the answer |
| `EscrowTransaction` | End (#48) | `CONFIRMED` + `confirmedAt` + `ledgerSeq`; or `FAILED` + `failedAt`; or `EXPIRED`. `errorCode` and `twTraceId` of a failed send are kept. `unsignedXdr` → null in every final status |
| `Escrow` | Deploy confirmed (#49) | `orderId`, `contractId`, `network` `testnet`, `type` `single-release`, `contractVersion` `v2`, `deployTxHash`. The `DEPLOY` row gets `escrowId` |
| `Order`, `OrderTransition` | Deposit verified (#50) | Only through `moveOrder(DEPOSIT_VERIFIED)`: `IN_CUSTODY`, `paymentDeadlineAt`, one history entry linked to the `FUND` transaction |
| `AuditLog` | Every build, submit, confirm; `DEPOSIT_CHECK_FAILED` with `errorCode` = check reason | Never XDR, never secrets (`src/lib/redact.ts`) |

Nothing else is stored: no balance, role, milestone, deposit or flag (`OD-T19`).

## Escrow transaction states

| From | To | When |
| --- | --- | --- |
| — | `BUILT` | Built for an allowed actor, state, step and time |
| `BUILT` | `EXPIRED` | The same rule as `SUBMITTED` → `EXPIRED`, with `builtAt` in place of `submittedAt` (the network has closed a ledger after `maxTime` and does not have it). Never replaced while alive |
| `BUILT` | `SUBMITTED` / `CONFIRMED` | Found on the network although not sent by us (seller submitted it directly, G-14): handled as submitted |
| `BUILT` | `SUBMITTED` | Signed XDR passes every check, before sending (conditional on `BUILT`) |
| `SUBMITTED` | `SUBMITTED` | 429 from `send-transaction`: `errorCode` `TOO_MANY_REQUESTS`; the same signed XDR may be sent again before `maxTime`. Any other failure of the send: `errorCode` = its code, kept when the row ends |
| `SUBMITTED` | `FAILED` | RPC `getTransaction` = `FAILED`. A refusal by Trustless Work never ends it: its code goes to `errorCode` and the row stays `SUBMITTED` |
| `SUBMITTED` | `CONFIRMED` | RPC `getTransaction` = `SUCCESS` (and, for a deploy, the on-chain escrow answers) |
| `SUBMITTED` | `EXPIRED` | RPC `NOT_FOUND` with, in the same answer, `latestLedgerCloseTime` > `maxTime` and `oldestLedgerCloseTime` ≤ `submittedAt` (Horizon fallback outside retention, research §2). Never by our clock |

`CONFIRMED`, `FAILED`, `EXPIRED` are final.

## Deposit steps (pure, `src/domain/deposit.ts`)

| Order and transactions | Next step for the seller |
| --- | --- |
| Not `CREATED` | none |
| A `SUBMITTED` transaction | `WAIT` (confirming), also after the deadline |
| `CONFIRMED` `FUND` | `VERIFY` (re-run the checks), also after the deadline: it was sent in time |
| Deadline passed, or settling | none |
| No `Escrow`, a `CONFIRMED` `DEPLOY` | `WAIT`: its escrow is being recorded (read on-chain at each confirmation); never a second deploy |
| No `Escrow` | `DEPLOY` (reuse a live `BUILT` deploy) |
| `Escrow`, no `CONFIRMED` `FUND` | `FUND` (reuse a live `BUILT` fund) |

Rows are read top-down; the first match wins.

## Deposit checks (pure, `src/domain/deposit-verification.ts`)

Each returns `pass`, `pending` or `failed` with a reason code. All must pass (escrow-integration §7).

| Code | Pass when | Otherwise |
| --- | --- | --- |
| `CONTRACT_MISMATCH` | Read `contractId` (on-chain and read-model) = `Escrow.contractId` | failed |
| `NOT_INDEXED` | Read-model answers and `lastLedgerSeq` ≥ the fund ledger | pending |
| `ANOMALIES` | `anomalies` empty | failed |
| `WRONG_TYPE` | `type` `single-release`, `contractVersion` `v2` | failed |
| `ENGAGEMENT_MISMATCH` | `snapshot.engagementId` = order id | failed |
| `CONFIG_MISMATCH` | On-chain roles, `amount`, `platformFee`, trustline (USDC SAC id), one milestone with `approvals.target` 1 equal the config of #49 | failed |
| `DISPUTED_OR_RELEASED` | Not disputed, not resolved, not released | failed |
| `BALANCE_SHORT` | On-chain balance ≥ order amount | pending |
| `SELLER_DEPOSITS_SHORT` | Σ deposits with `fromAddress` = seller **and** `assetInfo.contractId` = the USDC SAC ≥ order amount, summed exactly. Paging stops as soon as they cover the amount: sums only grow, so unread pages cannot change the answer. Other senders and other tokens neither count nor block | pending |
| `DEPOSITS_TRUNCATED` | Replaces `SELLER_DEPOSITS_SHORT` when the seller's deposits are short in the pages read and the bound (10 pages of 200) was reached with more to read. Logged as a warning | pending |
| `UNREADABLE` | Trustless Work answered, and the escrow settings are present | pending |

**Dust that remains a risk.** The read-model returns deposits newest first (checked on testnet). Dust sent before the
seller's fund cannot hide it: the fund is on the first page. Only more than 2000 transfers sent after the fund and before
a check reads it can push it past the bound; the order then stays pending (`DEPOSITS_TRUNCATED`) until its deposit
deadline. The first check runs at the confirmation of the fund, which leaves a window of seconds.

The balance is the chain-authoritative `escrow-balances` read; the on-chain escrow read always says 0. All checks run;
a failure wins over a pending one, and the first in table order is the reason. A failure is audited (`deposit.check`,
`errorCode` `DEPOSIT_CHECK_FAILED`, metadata `reason` and `fundTransactionId`) once per fund transaction and reason:
repeated confirmations of the same failure add nothing. Pending records nothing.
