# Operations

Runbook for whoever operates a deployment of the template. Setup and deploy are in
[`setup.md`](setup.md).

## Integrity alerts

The chain decides; the order follows (`OD-T11`). When the chain shows something the order cannot
express, the platform records an **integrity alert** for the operator. The full rules are in
`specs/010-webhooks/research.md` §7 and `OD-B19`.

### What raises one

| Code | When | Hold |
| --- | --- | --- |
| `OUTSIDE_ACTION_NOT_ALLOWED` | Someone with a role signed an action on Stellar, outside the app, that the order's rules do not allow at that moment (for example a release before the payment notice) | Only if it moved money: a release, a resolve or a withdraw |
| `OUTSIDE_ACTION_UNVERIFIED` | Allowed in principle, but the platform cannot verify that step yet (F-05, F-06 or F-07 adds it) | Same rule |
| `PLATFORM_KEY_OUTSIDE_APP` | The platform wallet, the settlement resolver or the admin signed something the app did not send: treat it as a leaked key | Yes |
| `ESCROW_CHANGED` | The escrow's properties or milestones changed (BR-07) | Yes |
| `MONEY_MISMATCH` | A payout's recipients or amounts differ from the order's settlement, or a final order's money rows do not balance (reason `UNBALANCED`) | No |

Most alerts name the transaction (`txHash`). Some carry a `reason` instead or as well:

| Reason | Code | When | Hold |
| --- | --- | --- | --- |
| `RELEASED_UNREAD` | Per the release signer (`OUTSIDE_ACTION_NOT_ALLOWED` for a seller in custody) | A flood of deposits hid the events, and the escrow reads released with no payout known to the order. No `txHash`: its money rows wait until the transaction is read | As the code's rule |
| `RESOLVED_UNREAD` | Per the dispute resolver | The same, for an escrow that reads resolved | As the code's rule |
| `DISPUTED_UNREAD` | `OUTSIDE_ACTION_UNVERIFIED` | The same, for an escrow that reads disputed. The signer cannot be named, so the order does not move | No |
| `UNKNOWN_KIND` | `OUTSIDE_ACTION_UNVERIFIED` | A party signed an event kind the platform does not know | No |
| `UNBALANCED` | `MONEY_MISMATCH` | A final order whose escrow is empty, but deposits ≠ payouts + fees | No |

A release or resolve already alerted, by its hash or from the escrow's state, is not alerted or
held again when it is read the other way later.

A stranger can cause none of them: deposits, other tokens and TTL extensions by anyone are
ignored or counted as excess. A buyer can cause an alert but never a hold. A seller holds an order
only by releasing their own funds outside the rules.

A failed deposit check (`deposit.check_failed`) is also logged with `alert: true`, once per fund
and reason. Its screen tells the seller that the platform was alerted.

### What a hold does

A hold is a mark on the order (`Order.holdAt`, `Order.holdCode`), never a state (`OD-B20`).

- Nothing starts on the order: no build, no send, and no move. These answer `409 ORDER_ON_HOLD`.
  That also stops time limits, because a timeout is a move.
- A transaction that was already sent still settles by the network, and its money is recorded.
  It does not move the order.
- When the hold is lifted, the next check of the order applies that effect with the time the
  transaction was sent. So nothing is lost and no deadline is missed because of the hold.
  Today that is the deposit check (the order page, the confirm route or the scheduler run it) and
  a party's dispute adopted during the hold (the next scheduler run moves the order).

### Find them

- Logs: `integrity.alert` with `alert: true` (and `deposit.check_failed` with `alert: true`).
- Logs: `webhook.retries_exhausted` with `alert: true`: a webhook that named a transaction no read
  showed, 10 times. It stops retrying and no longer holds its order's checks back; nothing was
  changed by it. Check the `txHash` in the explorer: a hash that does not exist is a test event
  (`pnpm webhooks:test` sends random hashes) or a misdelivery.
- Database, read only (`docker compose exec db psql -U p2p -d p2p` locally):

  ```sql
  SELECT "createdAt", "entityId" AS "orderId", "errorCode", metadata->>'txHash' AS "txHash",
         metadata->>'reason' AS reason, metadata->>'hold' AS hold
  FROM "AuditLog" WHERE action = 'INTEGRITY_ALERT' ORDER BY "createdAt" DESC LIMIT 20;

  SELECT id, state, "holdAt", "holdCode" FROM "Order" WHERE "holdAt" IS NOT NULL;
  ```

Each fact is recorded once. Reading the same transaction again, by webhook or by the scheduler,
adds no row.

### Handle one

1. Open the transaction in the explorer (`https://stellar.expert/explorer/testnet/tx/<txHash>`)
   and the escrow in the viewer (`https://viewer.trustlesswork.com/<contractId>`).
2. Compare it with the order and the state table (`docs/product/business-context.md` §5).
3. Contact the parties if money moved.
4. Never edit `state`, and never move the order by hand. Records are append-only.
5. Lift the hold only after the chain was checked and the money question is settled.

### Lift a hold

```bash
pnpm orders:lift-hold <orderId> --reason "<what you checked and decided>"           # shows, changes nothing
pnpm orders:lift-hold <orderId> --reason "<what you checked and decided>" --apply   # lifts
```

- It clears the hold and writes a `HOLD_LIFTED` audit row with the reason, together.
- It never sets a state: the normal rules and time limits apply again.
- An order without a hold, or a second lift, changes nothing.
- The reason is required: one line, 1 to 500 characters. Do not put personal or payment data in
  it.
- It uses the `DATABASE_URL` of `.env`, or of the environment when `.env` is missing.

**Wrong database protection.** The command runs against whatever `DATABASE_URL` points to,
including a deployed database, because that is where an operator needs it. So it never changes
anything on the first run:

- Without `--apply` it prints the database (host and name, never the user or password), the
  order's state, its hold and its latest alerts.
- An order id that is not in that database is refused. That is the usual sign of the wrong
  database.
- Check the `Database:` line, then run it again with `--apply`.

Locally, run it like `pnpm wallets:create`: on the host, or with `docker compose exec app` in front.
