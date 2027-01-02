# Quickstart: Cancellation and time limits (F-06)

## Part A — harness, testnet

The `.env` must pass the check in `.claude/rules/local-checks.md`. The platform wallet and the settlement resolver keys
are set and funded with testnet XLM (research §6). The app runs on `localhost:3000`; the scheduler runs with
`pnpm jobs:dev` (one tick a minute). The data is named `e2e-cancellation`. Every hash goes in the report, in full.

Set-up: two throwaway keypairs, S (seller) and B (buyer), with friendbot, the USDC trustline, and USDC for S (the F-05
harness). Take the database lock (`mkdir /home/user/.tw-locks/db`) before writing; release it at the end.

1. **Seller cancel, no deposit.** Order of 1 USDC, S cancels in `CREATED` → `200`, `CANCELLED` at once, history actor
   seller, offer available amount back. No escrow transaction.
2. **Buyer cancel without declaration.** New order; `POST …/cancel` as B with `{}` → `409 DECLARATION_MISSING`; with
   the declaration → `CANCELLED`; one `CancellationDeclaration` row, `textVersion` `v1`.
3. **Cancel against a sent deposit.** New order; S prepares and submits the fund; cancel as B before it is confirmed →
   `409 TRANSACTION_IN_FLIGHT`. The order ends `IN_CUSTODY`.
4. **Partial deposit 0.03.** New order; the harness funds 0.03 from S outside the page; B cancels → `202`, *Returning
   funds*. Within 5 minutes after the deposit build expired: platform dispute, resolve, `CANCELLED`. Expect
   `RETURN_TO_SELLER` 0.0296100, fees 0.0000900 and 0.0003000 (research §3, E3), balance 0, no `IN_DISPUTE` in the
   history.
5. **Partial deposit 0.005.** Same with 0.005 → `CANCELLED` with no on-chain step; balance 0.005 stays (`OD-B26`).
6. **Buyer cancel in custody.** Order of 1, S deposits → `IN_CUSTODY`. S asks to cancel → `403`. B cancels with the
   declaration → `202`. While it settles: B's notice prepare → `409 SETTLEMENT_PENDING`; S's release → `409`. By the
   5th tick: `CANCELLED`, `RETURN_TO_SELLER` 0.9870000, fees 0.0030000 and 0.0100000 (E5 numbers).
7. **Deposit timeout, none and partial.** Three orders left in `CREATED` past 15 minutes: one without an escrow, one
   with the escrow deployed and never funded (7b), one with 0.03 funded → all `CANCELLED` with actor platform
   (`DEPOSIT_TIMEOUT`); the first two with no on-chain step, the partial one returned as in step 4.
8. **Payment timeout.** Order in custody, nobody marks paid; at the deadline the buyer's notice prepare → `409
   DEADLINE_PASSED`; by the 5th tick `CANCELLED` (`PAYMENT_TIMEOUT`, actor platform), seller repaid minus fees.
9. **Wallet dispute after the payment deadline.** Order in custody; after the deadline and before the tick, the harness
   sends B's `dispute` from the wallet. Expect: an integrity alert without a hold, and the order still ends `CANCELLED`
   with the USDC returned (the resolver resolves B's dispute, as in E2).
10. **Confirmation timeout.** Order marked paid (F-05 harness), S does not release; after 60 minutes the platform's
    dispute lands (`CONFIRMATION_TIMEOUT <orderId>`) → `IN_DISPUTE`, one `Dispute` row opened by `PLATFORM`; S's release
    build then fails with `ESCROW_OPENED_FOR_DISPUTE_RESOLUTION`.
11. **Late deposits on `CANCELLED`.** On the order of step 6, fund 0.02 → at the next hourly closed visit:
    `withdraw-remaining-funds`, `EXCESS_TO_SELLER` 0.0197400 (E1 withdraw numbers). On order 7b (escrow never
    disputed), fund 0.02 → dispute at the next hourly visit, resolve at the one after, `RETURN_TO_SELLER` 0.0197400.
12. **Buyer pause.** With steps 6 and 8 as B, one more custody cancellation as B, once it is `CANCELLED` → B's next order is refused with
    `409 BUYER_PAUSED`; `GET /api/me` returns `buyerPausedUntil` = third `settlementIntentAt` + 24 h. B can still sell.
13. **Crash.** Repeat step 6 and stop the app after each of: intent, dispute sent, dispute confirmed, resolve sent.
    Start it again: it finishes without a second dispute or resolve (count the rows).

## Part B — two people in the browser

Real Cavos sign-in in two browsers, desktop and 390 px, light and dark. One screenshot per item.

1. `CREATED`: both see the countdown and "If the USDC is not deposited in time, the order is cancelled."; the seller
   cancels from the dialog (no declaration).
2. Buyer's dialog in `CREATED` and in custody: unchecked box with the `v1` text; send disabled until ticked; the fee
   lines with the order's percentages; in `CREATED`, "No deposit is in custody. If any USDC reached the
   escrow, it returns to the seller, minus fees."
3. *Returning funds* on both screens while the settlement runs, with the buyer's warning not to pay.
4. `IN_CUSTODY` at 5:00 left: the buyer reads "Time is almost up. If you already paid, press *I have paid* now. After
   the limit the USDC returns to the seller and you can no longer open a dispute."; the seller does not. A screen reader
   announces it once, and the end once.
5. Each `CANCELLED` text (buyer, seller, no deposit in time, not paid in time) with the returned amount, both fees and the
   transaction links; "In dispute: not confirmed in time".
6. The accept page during the buyer pause: the text with the local end time; the accept button disabled.
7. axe on the dialog and the countdown: no violation.
