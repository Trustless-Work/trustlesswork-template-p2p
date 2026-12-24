# Quickstart: Custody (F-04)

Needs the local database, testnet, the `.env` check of `.claude/rules/local-checks.md` (OK), a Trustless Work testnet API key
and the platform wallets of T014 in `.env`. Name test data `e2e-custody-*` and record every order id, `contractId` and `txHash`
in the report. Never print `.env` or a secret.

## Part A — harness, no person (T045)

Script in `../reports/custody-e2e/harness/`, aborting unless the `.env` check passes. Port 3000 and the database: one developer.

1. Keypairs S (seller), B (buyer), T (third party): friendbot, USDC trustline; S and T buy USDC with `pathPaymentStrictSend`
   from XLM (research §1).
2. S and B sign in: `POST /api/auth/challenge`, sign the prefixed message with the keypair, `POST /api/auth/verify`.
3. S adds a payment account and publishes a sell offer of 1 USDC; B accepts it.
4. S: `GET /deposit` → `DEPLOY`; `POST /deposit`; sign the XDR with S; submit; confirm until `CONFIRMED`; an `Escrow` row exists.
5. S: `POST /deposit` → `FUND`; do not sign; `POST /deposit` again before the network passes `maxTime` → the **same** build;
   after it → a new `FUND` on the **same** `contractId`.
6. Alter the signed XDR (another signer, or one byte) → `XDR_MISMATCH`; nothing sent.
7. T funds 0.1 USDC to the escrow directly through Trustless Work (outside the app).
8. S signs and submits the fund; confirm → `IN_CUSTODY`; T's deposit did not count and did not block; payment deadline set.
9. `GET /escrow` as S and B: named roles (platform, resolver, admin, arbiter = the `.env` wallets), deposits of S and T. As a
   third session: 404.
10. A new order left 15 minutes: `POST /deposit` → `DEADLINE_PASSED`.
11. Database: `Escrow` holds only the reference; final `EscrowTransaction` rows have no XDR; no balance anywhere.
12. Client bundles and every answer: no API key, no `S…` seed.

## Part B — Cavos, people (T049)

Two people signed in with Cavos (A seller, B buyer), ready wallets, A with ≥ 2 USDC.

1. A publishes a sell offer; B accepts it. A sees three steps and why two approvals; B sees "deposit in progress".
2. A approves the first window; "Create escrow" is done only after the server confirms.
3. A rejects the second window: the message says so; reload; continue with the same `contractId`.
4. A approves: `IN_CUSTODY`; the signed hashes equal the built ones (CV-13).
5. Panel for A and B, with viewer and explorer links; unreachable `TRUSTLESS_WORK_API_URL` → only the panel errs, with retry.
6. Screens in light and dark, 1280 and 390 px, without axe errors.

Not covered: webhooks (F-13), a deposit confirmed after the deadline, a real 429, mainnet. The fee measurements are T008.
