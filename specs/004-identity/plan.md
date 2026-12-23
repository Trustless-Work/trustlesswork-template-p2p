# Implementation Plan: Identity and wallet with Cavos (F-01)

**Branch**: `004-identity` | **Date**: 2026-12-23 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/004-identity/spec.md`

## Summary

Cavos gives the wallet in the browser. The server gives a session to whoever signs a single-use message with it. The
`(app)` route group requires that session; its working sections also require a wallet that the network says is ready.
Tracks epic #20 and sub-issues #21–#27.

## Technical Context

**Language/Version**: TypeScript 5 (strict), Node.js ≥ 22.18

**Primary Dependencies**: new: `@cavos/kit` 0.6.2, `@stellar/stellar-sdk` 16 (server only in our code)

**Storage**: PostgreSQL; models of F-09, no migration

**Testing**: Vitest; `*.db.test.ts` for challenge and session; real wallet by hand (quickstart)

**Target Platform**: current Chrome, Safari and Firefox, from 360 px

**Project Type**: Next.js web application

**Performance Goals**: the landing downloads nothing of the wallet

**Constraints**: testnet; keys never in our page; tokens of the style guide only

**Scale/Scope**: 2 public pages, onboarding, 6 placeholder sections, 4 endpoints, 7 sub-issues

No `NEEDS CLARIFICATION`. Decisions are in [research.md](research.md).

## Constitution Check

| Principle | Status |
| --- | --- |
| I. Spec before code | Pass |
| II. Simplicity | Pass: no session library, no generic onboarding engine, no abstraction over wallets |
| III. Verified | Pass: each rule has a test that fails without it; FR-001 is proved with a real wallet before closing |
| IV. Surgical | Pass: outside this feature, only env, the landing text it makes false, and docs |
| V. Secure and reproducible | Pass: no new secret; app starts without a Cavos account |
| VI. Business rules | Pass: roles by address; the arbiter is not stored |
| VII. Custody integrity | Pass: no escrow code ships; the trial code is deleted |

Re-checked after design: no violations.

## Project Structure

```text
next.config.ts  src/proxy.ts                  # CSP header; requested path for the layout
src/lib/csp.ts
src/lib/env/                                  # Cavos, arbiter and escrow asset
src/lib/auth/                                 # server-only
├── wallet-signature.ts                       # prefix and verification
├── challenge.ts                              # create, message, open limit
├── session.ts                                # create, find, revoke, require*
├── session-cookie.ts  user-response.ts
├── requested-path.ts  require-page-session.ts # pages: go to sign-in and back
└── testing/sign-in.ts                        # helper of the tests
src/lib/api/same-origin.ts  parse-body.ts
src/app/api/auth/{challenge,verify,logout}/route.ts  api/me/route.ts  api/access.test.ts
src/helpers/{return-path,stellar}.helper.ts
src/providers/wallet-provider.tsx  src/hooks/use-wallet.ts
src/components/ui/{dropdown-menu,skeleton,notice}.tsx
src/components/shared/{no-data,pending-section}.tsx
src/components/shared/{copy-button,external-link,text-link}.tsx  # move from the landing
src/features/auth/
├── schemas/ services/ utils/                 # session API, Horizon and friendbot, wallet messages
├── hooks/                                    # sign-in, email code, readiness, onboarding, sign-out, guard
├── ui/                                       # sign-in card, email form, steps, header, account menu
├── views/                                    # sign-in-view, onboarding-view, app-shell-view
└── testing/wallet.ts                         # fake wallet of the unit tests
src/app/(wallet)/(auth)/{login,signup}/page.tsx
src/app/(wallet)/(app)/layout.tsx             # requires a session
src/app/(wallet)/(app)/onboarding/page.tsx
src/app/(wallet)/(app)/(sections)/            # shell and wallet gate: market, offers, orders, dashboard, profile, arbiter
```

**Structure Decision**: a vertical slice (`docs/engineering/architecture.md` §4). `useWallet` is shared because F-04 to F-07 sign with it.

**The trial (#21)**: a page and an endpoint that live only in the working copy, never in a commit. They run each point
with a real wallet and save hashes, times and one real signature, which becomes the test fixture.

## Complexity Tracking

No constitution violations.
