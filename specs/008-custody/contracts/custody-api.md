# Contract: custody API

Same conventions as `specs/007-orders/contracts/orders-api.md`: `x-request-id`, errors `{ code, message, requestId }`, session
required (401), `Origin` of the app for `POST` (403), 400 `VALIDATION_FAILED`, 404 `ORDER_NOT_FOUND` for unknown, malformed and
foreign orders. No answer contains XDR other than `unsignedXdr` to its signer, secrets, payment details or raw upstream bodies.

| Endpoint | Who | Input | Success | Issue |
| --- | --- | --- | --- | --- |
| `GET /api/orders/[id]/deposit` | buyer, seller | — | 200 `DepositStatus` | #48, #49 |
| `POST /api/orders/[id]/deposit` | seller | — | 200 `BuiltTransaction` (new or reused) | #49 on #48 |
| `POST /api/orders/[id]/escrow-transactions/[txId]/submit` | the expected signer | `{ signedXdr }` | 202 `TransactionStatus` | #48 |
| `POST /api/orders/[id]/escrow-transactions/[txId]/confirm` | buyer, seller | — | 200 `TransactionStatus` | #48, #50 |
| `GET /api/orders/[id]/escrow` | buyer, seller; arbiter if disputed | — | 200 `EscrowPanel` | #52 |

`DepositStatus` = `{ step: "DEPLOY" | "FUND" | "VERIFY" | "WAIT" | null, transaction: TransactionStatus | null, contractId,
readiness: { xlm, hasTrustline, assetBalance, problems: ("NO_XLM" | "NO_TRUSTLINE" | "NO_USDC")[] } | null (seller only),
check: { result: "pass" | "pending" | "failed", reason } | null, deadlineAt, now }`. `check` is computed on every `GET` once the
fund is confirmed (reasons: data-model "Deposit checks"); a pass moves the order to `IN_CUSTODY`.

`BuiltTransaction` = `{ id, action, unsignedXdr, txHash, expiresAt }`.

`TransactionStatus` = `{ id, action, status: "BUILT" | "SUBMITTED" | "CONFIRMED" | "FAILED" | "EXPIRED", txHash, errorCode,
orderState, check }`. `orderState` changes only after confirmation.

`EscrowPanel` = `{ exists: false }` or `{ exists: true, contractId, assetCode, status, amount, balance, milestone: { description,
status, approved }, roles: [{ role, address, name }], deposits: [{ from, fromName, amount, txHash, at }], depositsHasMore,
viewerUrl, explorerUrl }`. `role` ∈ `approver`, `serviceProvider`, `releaseSigner`, `disputeResolver`, `receiver`, `platform`,
`admin`, `observer`. `name` ∈ `buyer`, `seller`, `platform`, `arbiter`, `settlementResolver`, `admin`, `unknown`: addresses
compared with the order and today's platform settings. `status`, `amount`, `balance` and deposits come from the read-model;
roles and the milestone from the contract. `deposits` lists only those in the order's asset contract (anyone can send any
token to an escrow), from any sender. A contract the read-model has not indexed yet answers `ESCROW_UNAVAILABLE`.

| Code | Status | Endpoint | When |
| --- | --- | --- | --- |
| `TRANSITION_NOT_ALLOWED`, `DEADLINE_PASSED`, `SETTLEMENT_PENDING` | 409 | deposit `POST`, submit | `checkTransition` of `DEPOSIT_VERIFIED` |
| `ACTOR_NOT_ALLOWED` | 403 | deposit `POST`, submit | Not the seller / not the expected signer |
| `TRANSACTION_IN_FLIGHT` | 409 | deposit `POST` | A transaction of the order is `SUBMITTED`, or the deploy landed and its escrow is not recorded yet (step `WAIT`) |
| `ESCROW_UNAVAILABLE` | 503 | deposit, escrow | Escrow settings missing, or Trustless Work down, rate-limited or timed out |
| `WALLET_NOT_READY` | 409 | deposit `POST` | `readiness.problems` not empty; the body also has `problems` |
| `DEPOSIT_SENT` | 409 | deposit `POST` | Step `VERIFY`: the fund is confirmed, nothing to build |
| `DEPOSIT_STEP_CHANGED` | 409 | deposit `POST` | The step changed between the build and its storing (for example the escrow was recorded): reload |
| `ESCROW_ROLES_INVALID` | 409 | deposit `POST` | Two roles of the escrow share a wallet (TW-ROLE-1/2/3); nothing is sent to Trustless Work. Logged as an alert |
| `ESCROW_CONFIG_REJECTED` | 502 | deposit `POST` | Trustless Work refused the build for another reason (for example a fractional `platformFee`, TW-API-7). No row. Logged as an alert |
| `BUYER_TRUSTLINE_MISSING` | 409 | deposit `POST` | Trustless Work `ESCROW_RECEIVER_TRUSTLINE_MISSING` |
| `STELLAR_UNAVAILABLE` | 503 | deposit `POST` | Horizon could not be read (readiness) |
| `XDR_MISMATCH` | 409 | submit | Hash ≠ stored, other order, other source, not signed by the signer, fee-bump, unparsable |
| `TRANSACTION_EXPIRED` | 409 | submit | `maxTime` passed, or status `EXPIRED` |
| `ALREADY_SUBMITTED` | 409 | submit | Status not `BUILT`, except a resend of the same hash after a 429 |
| `RATE_LIMITED` | 429 | submit | Trustless Work answered 429; status stays `SUBMITTED`; body has `retryAfterSeconds`; send the same signed XDR again |

Any other failure of the send answers 202 with status `SUBMITTED` and `errorCode` = the Trustless Work code: a refusal never
ends a transaction. The page keeps confirming until the hash lands, fails on the network, or expires (the time bound, minutes).
The seller sees the reason (by `errorCode`) and that a new approval is possible once this one expires. The
confirm route never answers an error for an unreachable network: it returns the current status.

**What the client does (#51).** Server state drives every step; the client keeps no deposit state of its own.

- `step` `WAIT` with `transaction.status` `SUBMITTED`: `POST …/confirm` on that transaction every 3 s until it changes.
- `step` `WAIT` with `transaction` a `CONFIRMED` `DEPLOY`: the escrow is being recorded. Keep calling `POST …/confirm` on that
  deploy every 3 s (each call reads the contract again) until `step` becomes `FUND`. Never ask for a new deploy.
- `step` `VERIFY` with `check.result` `pending`: show "still confirming" and poll `GET /deposit` (or confirm the fund) every
  3 s until `orderState` is `IN_CUSTODY`. `failed`: show the reason; the order waits for its deadline (F-06).
