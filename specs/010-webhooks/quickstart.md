# Quickstart: Webhooks and reconciliation (F-13)

You need:

- the local database and the app on `localhost:3000` (another local port works: pass `--url` to `pnpm webhooks:test`
  and `pnpm jobs:dev`, and set `NEXT_PUBLIC_APP_URL` to it);
- the `.env` check of `.claude/rules/local-checks.md` passing (OK);
- `TRUSTLESS_WORK_WEBHOOK_SECRET` and `CRON_SECRET` in `.env`;
- the platform wallets of F-04.

Name test data `e2e-webhooks-*` and record every order id, `contractId` and `txHash` in the report. Never print `.env`, a
secret or a signature. Port 3000 and the database are for one developer at a time.

## Part A — local, no tunnel (T051)

1. `pnpm webhooks:test` (an `escrow.deposited` event for a contract of no order) → `204`; one `WebhookEvent` row, `IGNORED`.
2. `pnpm webhooks:test --duplicate` → `204`, then `200`; one new row (a new event id), not two.
3. `pnpm webhooks:test --bad-signature` → `401`; `pnpm webhooks:test --old-timestamp` → `401`; no new row.
4. A body over 64 KiB (`curl --data-binary @big.json`) → `413`; no row.
5. Run the F-04 deposit harness (`specs/008-custody/quickstart.md` Part A) up to the submitted `FUND`. Stop it before it
   confirms, and close nothing else.
6. With `pnpm jobs:dev` running and no webhook: within two runs the `FUND` is `CONFIRMED`, the order is `IN_CUSTODY`, there
   is one history entry, and one `DEPOSIT` row matches the trail.
7. `pnpm webhooks:test --type escrow.deposited --contract <that contractId>` → `204`; still one history entry (repeat:
   idempotent). Its `txHash` is random, so the event stays `FAILED` `RECONCILE_PENDING` and stops after 10 attempts
   (`webhook.retries_exhausted`, about 5 minutes); from then on it no longer holds the order's checks back.
8. `curl -i localhost:3000/api/cron/tick` without the header, and again with a wrong one → `401` both times.
9. Two `curl` calls to the tick at the same moment, with the right secret → the counts of each; no duplicate transition or
   money row (check with SQL).
10. An outside action, with harness keypairs on the escrow of step 6:
    - the buyer keypair opens a dispute directly through Trustless Work (built with the API, signed by the keypair, sent
      without the app) → the next tick puts the order in `IN_DISPUTE`, with an adopted `DISPUTE` transaction;
    - on another order in `IN_CUSTODY`, the seller keypair approves and releases directly → an `INTEGRITY_ALERT` audit row,
      `holdAt` set and the state unchanged. Before F-05 no action route exists for that state; the db tests of T045 cover
      the `409 ORDER_ON_HOLD` refusal.
11. For the released order: `MoneyMovement` rows for the deposit, the payout and both fees. The deposits equal the rest, to
    the 7th decimal. Each `txHash` opens in Stellar Expert.
12. Deliveries out of order, late, duplicated and forged, with the real hashes of steps 6 and 10 (signed like Trustless
    Work does; the `pnpm webhooks:test` hash is random):
    - with the scheduler stopped, `escrow.released` of the outside release before the older `escrow.deposited` of its
      fund → `204` both; one alert, the hold, the three payout rows, still one history entry;
    - the same delivery again → `200`; the same action under a new id → `204`, nothing new;
    - `escrow.disputed` and `escrow.deposited` for the order already `IN_DISPUTE` → `204`; nothing new, both
      `PROCESSED` once the order's checks complete;
    - a forged signature → `401`, no row.

## Part B — real delivery, needs a tunnel (T052)

**Not verified until someone runs it.** Trustless Work refuses `localhost`.

1. `cloudflared tunnel --url http://localhost:3000`.
2. Backoffice → Webhooks → Add webhook endpoint: `https://<tunnel>/api/webhooks/trustless-work`, testnet, all `escrow.*`
   events. Copy the secret (shown once) to `TRUSTLESS_WORK_WEBHOOK_SECRET` without printing it, then restart.
3. Stop `pnpm jobs:dev`. Make a deposit on a new order (harness or Cavos) and close the tab after the second approval.
4. Expect `escrow.initialized`, `escrow.funded` (ignored) and `escrow.deposited` rows; the order is `IN_CUSTODY` from the
   webhook alone.
5. Delete the endpoint when done; the tunnel address changes every time.
