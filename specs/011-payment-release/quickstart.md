# Quickstart: Payment, chat and release (F-05)

## Part A — harness, testnet

The `.env` must pass the check in `.claude/rules/local-checks.md`. The app runs on `localhost:3000`. The data is named
`e2e-payment-release`.

1. Two throwaway keypairs: S (seller) and B (buyer), with friendbot, the USDC trustline, and USDC for S.
2. An offer and an order of 1 USDC; S deposits through the F-04 harness → `IN_CUSTODY`.
3. Payment details:
   - as B: `200` and one audit row; asked again: still one row;
   - as S: `200`;
   - as a stranger: `404`;
   - on a second order still in `CREATED`: `409`;
   - the reference is the end of the order id (`XXXX-XXXX`), different from the second order's, which was created in
     the same minute.
   - Search every answer for the account number: it appears only in the B and S answers of step 3.
4. B attaches a bank reference (F-14) and does not sign: the order stays `IN_CUSTODY`.
5. B prepares the notice, signs and submits → `PAYMENT_MARKED`. Then check:
   - the escrow's milestone 0 reads `payment_marked`;
   - the balance is unchanged and the escrow is not released;
   - the on-chain evidence is `p2p-evidence:<id>`;
   - `confirmationDeadlineAt` is the confirmation time + 60 min.
6. S prepares the release. A notice prepared again by B gets `409`; a release prepared by B gets `403`.
7. S signs the release → `COMPLETED`. Then check:
   - the buyer received the net amount;
   - the money rows are payout + protocol + platform = 1.0000000;
   - send the same signed XDR to Trustless Work again through the adapter (harness only; the app's submit route refuses a
     confirmed transaction first): the answer is `ESCROW_ALREADY_RELEASED`, and after a confirm the order stays `COMPLETED`.
8. A second order: S deposits 1.05 for 1 (0.05 as a second fund from S, outside the page) → release → the scheduler
   tick returns the excess. Expect:
   - `EXCESS_TO_SELLER` 0.0493500;
   - fees 0.0001500 and 0.0005000 (TW-FEE-5);
   - escrow balance 0.
9. The chat:
   - B and S write;
   - a stranger gets `404`;
   - `<script>alert(1)</script>` comes back as text;
   - 11 messages in a minute: the 11th is `429`;
   - after `COMPLETED`, `canWrite` is false;
   - 60 messages in all (the harness waits out the limit): the latest page has 50 and `hasOlder`; `before` returns the
     first 10.
10. A late notice: on a third order, wait for `paymentDeadlineAt` → prepare gives `409 DEADLINE_PASSED`.

## Part B — two people in the browser

Real Cavos sign-in in two browsers, desktop and 390 px, light and dark. Walk the trade of Part A from offer to
`COMPLETED`, one screen per state (app-flow §5). Take screenshots of each primary action and of the result screen.
