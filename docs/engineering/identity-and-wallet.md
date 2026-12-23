# Identity and Wallet

How a person signs in, gets a Stellar wallet and becomes able to trade. Platform facts
are cited as `CV-*` ([`cavos.md`](../platforms/cavos.md)) and `TW-*` ([`trustless-work.md`](../platforms/trustless-work.md)).
Decisions: `OD-T01`, `OD-T12`, `OD-T16`.

## 1. Two layers

| Layer | Proves | Owner |
| --- | --- | --- |
| **Cavos login** (Google, GitHub, email code) | Who opens the wallet on this device | Cavos |
| **App session** (cookie) | That the caller controls a `G…` address | This app |

The backend never trusts the Cavos `userId` or email sent by the browser: they are client
claims. **The user's identity in our database is the wallet address**, proven by signature.
No auth provider (Clerk, Supabase, …) is involved.

## 2. Sign-in

`/login` and `/signup` keep their own screens and call `useCavos()` without the Cavos
modal (CV-10). Both run the same flow (CV-3); only the copy differs. The endpoints and the message are in
[`auth-api.md`](../../specs/004-identity/contracts/auth-api.md).

```mermaid
sequenceDiagram
  participant U as Browser
  participant C as Cavos (vault)
  participant B as BFF
  participant DB as Postgres
  U->>C: login(google | github) or email code
  C-->>U: wallet, address G…
  U->>B: POST /api/auth/challenge { address }
  B->>DB: store single-use challenge (5 min)
  B-->>U: message
  U->>C: signMessage(message)
  C-->>U: ed25519 signature
  U->>B: POST /api/auth/verify { challengeId, signature }
  B->>B: verify over the prefixed bytes (CV-12)
  B->>DB: consume challenge, upsert User, create Session
  B-->>U: Set-Cookie (HttpOnly)
```

Rules:

- The message contains the app domain, address, network, nonce, issue and expiry times.
- An address has at most 5 open challenges; a new one removes the oldest. Rejecting instead would let anyone lock
  its owner out.
- A challenge is single use: it is consumed atomically before the session is created.
- The signature is verified against the address **stored with the challenge**, never one
  sent with the signature.
- The session token is random (32 bytes). The database stores only its SHA-256. The cookie
  is `HttpOnly`, `Secure` (except on `localhost`), `SameSite=Lax`, 7 days.
- Logout revokes the session row and calls Cavos `logout()`.
- If the Cavos wallet address differs from the session address, the app ends the session.
- A valid session without a connected wallet can look around; a notice offers to connect it.
- The page to return to travels in `next` and only accepts pages of the app. The callback URL has no query, so it
  waits in `sessionStorage` while the person is at Google or GitHub.

This is the SEP-10 idea (prove control of an account by signing a challenge) using a signed
message instead of a Stellar transaction.

## 3. Wallet onboarding

A signed-in user cannot trade until the wallet is ready. `/onboarding` runs each missing
step and can be resumed; every step is checked on-chain, not stored. Ready means steps 1 and 2: at least 5 XLM and
the trustline. If the network does not answer, nobody is sent here by mistake.

| Step | How | Why |
| --- | --- | --- |
| 1. Account with XLM | Friendbot (testnet), then `create()` if the wallet is still `undeployed` | Escrow transactions are paid by their signer (§4) |
| 2. USDC trustline | `addTrustline` (sponsored, CV-15) | TW-ENV-6: needed to send or receive the asset |
| 3. Testnet USDC (sellers) | Link to the [Circle faucet](https://faucet.circle.com/) | Needed to deposit |
| 4. Backup (recommended) | `enrollPasskeyDefault()` | New-device access (CV-17) |

`needs-device-approval` blocks signing: the app shows a restore screen (sign in again, or
passkey) instead of the trading actions.

## 4. Who pays network fees

Trustless Work returns a transaction whose source is the signer, and rejects fee-bump
envelopes (TW-TX-6). Cavos sponsorship relies on fee-bumps (CV-14) and leaves the account
with 0 XLM (CV-11). The two do not combine: **each user needs a little XLM of their own**.

- **Testnet (v1):** friendbot provides it for free during onboarding (`OD-T16`).
- **Mainnet:** open (`OD-T17`). Likely a small XLM top-up from a platform wallet.

**Proved on testnet (2026-12-23)** with a real Cavos wallet: friendbot gave it 10,000 XLM, then the sponsored account
registration and trustline succeeded, and it paid for its own escrow `deploy` and `fund` (§5).

## 5. Signing an escrow action

The client calls `wallet.signXdr(unsignedXdr)` (CV-13) and posts the result to the submit
route. The hash check of [`escrow-integration.md`](escrow-integration.md) §6 holds because
Trustless Work builds with source-account authorization. Proved on testnet with a real Cavos wallet (2026-12-23):
the signed hash equals `txHash` in the deploy
`6d3d4f1c4924f9a75cf0b4d0fa39ebdd2332c229f59ed22b5877816d7e44e209` and in the fund
`eae414267930610867fbd75f5a73d46b12993a2080be4841d1d944c4ae167c49`. An unsigned transaction is valid for 300 s; signing,
approval included, took 9 s and 4 s. Each
signature opens the vault's approval modal (CV-16), so a deposit (deploy, then fund) asks
twice. The Cavos dashboard rule stays **Ask the user**.

## 6. Arbiter

The arbiter signs in like any user. For everyone else `/arbiter` answers 404. A session is the arbiter's when its address equals
`ARBITER_WALLET_ADDRESS`. The permission is not stored in the database. The arbiter cannot
publish offers or accept orders (§2, `OD-B06`).

## 7. Where the provider mounts

`CavosProvider` mounts once in the `(wallet)` layout, which contains the auth screens and
the app. The landing page never loads it (`src/app/landing-isolation.test.ts`). Any feature reaches the wallet with
`useWallet` (`src/hooks/use-wallet.ts`). Without an App ID the app starts and only sign-in is disabled.
