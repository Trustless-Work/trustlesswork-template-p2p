# Research: Identity and wallet with Cavos (F-01)

Checked on 2026-12-23 in the published code of `@cavos/kit` 0.6.2, the guides of Next.js 16.5 in `node_modules`, and
against the real services. Platform facts live in `docs/platforms/`; here are the decisions.

| Topic | Decision | Why | Rejected |
| --- | --- | --- | --- |
| Kit version | Stay on 0.6.x (0.6.2) | It is the version of `OD-T12` and has everything used here. The facts were verified on it | 0.7: nothing in this feature needs it, and it reopens the verification |
| Kit without App ID | The variable is optional; the sign-in screens show a notice | The landing promises an app that starts with no account | Required: `docker compose up` would fail on a new clone |
| Signature check | `Keypair.verify` of `@stellar/stellar-sdk` over prefixed bytes | One maintained implementation of keys and checksums; F-04 needs it too | The wallet kit on the server; hand-written Ed25519 key parsing |
| Use the challenge once | `updateMany` where not used and not expired, inside the transaction that creates user and session | The database decides the winner of a race | Read, then write |
| Open challenges per address | 5; a new one removes the oldest | Whoever knows an address cannot lock its owner out | Rejecting the sixth |
| Session | Random token in a cookie, SHA-256 in the database | Can be revoked; a leaked table gives no access | JWT: cannot be revoked without a table |
| Session check | In the `(app)` layout and in each endpoint. `proxy.ts` only passes the requested path | Next.js advises against deciding access in the proxy, and a layout cannot read the path | Decide in the proxy |
| Return path | In the URL, and in `sessionStorage` while the person is at Google or GitHub | The kit sends `origin + pathname` as callback, exactly the registered URL: the query is lost | Register every URL |
| CSP | One header for all pages, with `'unsafe-inline'` for scripts | Nonces would turn the static landing into a dynamic page | Nonces; the experimental hashes of Next.js. Recorded as a limit in architecture §6 |
| Readiness | The browser reads Horizon through one query, shared by onboarding and the app | It is public data and must be fresh after each step | A server endpoint that only forwards it; storing it |
| Network cannot be read | Not blocking | Browsing needs no wallet; signing fails safely on its own | Send to onboarding by mistake |
| Shell | One public view of `features/auth`; menu and empty state in `components/` | It needs the session and the sign-out; features cannot import each other | A `shell` feature that imports `auth` |

## Observed

- The callback URL must be registered exactly: `http://localhost:3000/login` and `/signup`. Otherwise Cavos answers 500, "redirect_uri is not registered for this app".
- Friendbot refuses an address that already has the starting balance (400). The step therefore trusts the network, not the answer.
- The kit reports `undeployed` after friendbot until it connects again or `create()` runs. `addTrustline` refuses while `undeployed`.
- Trustless Work: the hash before signing equals its `txHash`; a transaction is valid about five minutes; `fund` without balance is refused when it is built (409 `ESCROW_INSUFFICIENT_FUNDS_FOR_FUNDING`). Hash in `docs/platforms/trustless-work.md`.
- The kit loads the logo of the Cavos app from its storage host, so the image policy needs it.
