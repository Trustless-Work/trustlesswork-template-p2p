# Cavos — Platform Reference

What `@cavos/kit` is and how it behaves on Stellar. This file holds **platform facts
only**; how this template uses them is in [`identity-and-wallet.md`](../engineering/identity-and-wallet.md).

Verified on **2026-12-23** against <https://docs.cavos.xyz> and the published source of
`@cavos/kit` 0.6.2 and 0.7.1. Facts are cited as `CV-*`. Re-verify before `/speckit.plan`.

| ID | Fact |
| --- | --- |
| CV-1 | Self-custodial embedded wallets. No seed phrase, no MPC. The key is derived on the user's device and lives in the **Cavos vault**, an iframe on `vault.cavos.xyz`. The page only receives public keys and signatures. |
| CV-2 | On Stellar the wallet is a classic `G…` account (Ed25519). It can sign Soroban invocations, so it can hold any Trustless Work role. |
| CV-3 | Login (Google, Apple, email code; GitHub and Telegram optional, web only) only yields a stable `userId`. **It never signs transactions.** Sign-up and sign-in are the same operation. |
| CV-4 | Google, Apple and GitHub work with Cavos's own OAuth apps: only `NEXT_PUBLIC_CAVOS_APP_ID` is needed. |
| CV-5 | Callback URLs and allowed web origins are registered in the Cavos dashboard and matched **exactly** (scheme, host, port, path; no wildcard). Every preview or tunnel domain is a new origin. Without a registered origin the vault does not load. |
| CV-6 | The address comes from the Cavos registry, keyed by `(userId, appId, chain, network)`. The dashboard `environment` flag does not change it. Observed 2026-12-23: each environment of the dashboard shows its own *Environment ID*. With the ID of *Production* as App ID, `development` answers `environment_not_found` and `Invalid App ID`. |
| CV-7 | **`appSalt` must never change.** It is the key-derivation salt: changing it leaves every user with a different, empty wallet. |
| CV-8 | Switching to your own GitHub OAuth app gives every GitHub user a new identity and an empty wallet. |
| CV-9 | Email codes only reach providers with an MTA-STS policy (Gmail, Outlook/Hotmail, Proton). Others fail with `email_undeliverable`. A code lasts 5 minutes and allows 3 attempts; resend after 60 seconds. |
| CV-10 | React: `CavosProvider` and `useCavos()` from `@cavos/kit/react` (client only). `login(provider)`, `sendOtp`, `verifyOtp`, `logout`, `wallet`, `walletStatus`, `authError`. Omitting `modal` renders no modal, so the app can use its own screens. The provider completes the OAuth callback (`?cavos_auth_code=`) when it mounts. |
| CV-11 | `wallet.status`: `undeployed` (address known, no on-chain account), `ready`, `needs-device-approval` (this device has no key). `create()` creates the account sponsored, holding **0 XLM**. Observed 2026-12-23: after friendbot created the account, `create()` still ran (sponsored, transaction starting `0dbbe503ffe6`) and the status became `ready`. |
| CV-12 | `signMessage(message)` → `{ signature: Uint8Array, publicKey: "G…", curve: "ed25519" }`. The signed bytes are `"Cavos Signed Message:\n" + <byte length> + "\n" + message`. Works while `undeployed`. Observed 2026-12-23: it took 5 ms, so no approval modal, and our server accepts the signature (it is a test fixture). |
| CV-13 | `signXdr(unsignedXdr)` returns the signed XDR and does **not** submit. Source-account authorization leaves the transaction hash unchanged. If the transaction carries address-credential auth entries for this account, they are re-signed and the **hash changes**. Observed 2026-12-23: a Trustless Work v2 `deploy` and `fund` kept their hash (transactions `6d3d4f1c4924…` and `eae414267930…`). |
| CV-14 | The relayer sponsors account creation, trustlines and calls submitted **through Cavos**, using fee-bump envelopes. It does not sponsor a transaction signed with `signXdr` and submitted elsewhere. |
| CV-15 | `addTrustline({ code, issuer })` is sponsored and needs `status === "ready"`. `tokenBalance({ code, issuer })` returns a decimal string. Observed 2026-12-23: sponsored, about 8 s, transaction `badd4e9b705ed8df24ecd38874cb0502db7ee7d062a0c9a3e8ddf47d7391b348`. |
| CV-16 | Vault approvals: contract calls are always over the limit, so with the default rule (**Ask the user**) every escrow signature shows the vault's own approval modal. Rejection throws `kit/vault: the user rejected this transaction`. |
| CV-17 | Recovery on a new device: enclave (sign in again; needs `socialRecovery: true` **and** the dashboard toggle, off by default) or a passkey added with `enrollPasskeyDefault()`. |
| CV-18 | A strict CSP must allow `frame-src https://vault.cavos.xyz` and `connect-src` for the Cavos backend, Stellar RPC/Horizon and `https://tuf-repo-cdn.sigstore.dev`. |
| CV-19 | Testnet sponsorship is free. Mainnet spends the organization's prepaid XLM. |

**Version.** This template uses `@cavos/kit@^0.6.1` (`OD-T12`), which resolves to 0.6.x.
Kits below 0.6.0 no longer work with email, GitHub or recovery. 0.7.1 exists and keeps the
Stellar methods above; F-01's plan decides whether to move.

**Not used:** `deployEscrow` and `TrustlessWorkEscrow` from `@cavos/kit`. They call the
contracts directly and bypass the server checks of
[`escrow-integration.md`](../engineering/escrow-integration.md) §6.
