# Architecture

Target architecture for the P2P app. Business rules come from
[`business-context.md`](../product/business-context.md); entities and actor actions from
[`domain-model.md`](../product/domain-model.md); custody mechanics from
[`escrow-integration.md`](escrow-integration.md) and the platform reference
[`trustless-work.md`](../platforms/trustless-work.md). Items that depend on an open decision name it.

> **Current state (2026-12-23):** code lives in `src/` since F-00 (RD-02), and the database since F-09. §4 is the target: a
> folder is created with its first file, never empty.

## 1. System context

| Element | Kind | Responsibility |
| --- | --- | --- |
| Buyer, Seller | People | Trade with each other; each signs their own escrow actions with their own Cavos wallet (`OD-T12`). |
| Arbiter | Platform operator | Resolves party and timeout disputes with the arbiter wallet, never a party (`OD-B06`). |
| Web app | Next.js (App Router) | UI plus route handlers (BFF) that enforce sessions, actor permissions and the state machine, and build/relay escrow transactions. |
| Platform signer | Server module | Signs with the platform wallet (system disputes) and the settlement resolver (cancellation returns, excess returns). Keys only via `serverEnv`. |
| Cavos | External service | Login and self-custodial wallets; keys stay in its vault iframe. Never an authority for our sessions ([`identity-and-wallet.md`](identity-and-wallet.md)). |
| Persistence | PostgreSQL + Prisma (`OD-T02`) | Offers, orders, history, chat, evidence records, escrow references and transactions, money ledger, audit log ([`data-model.md`](data-model.md)). |
| File storage | S3-compatible private bucket (`OD-T18`) | Receipts and dispute files ([`evidence.md`](evidence.md)). |
| Scheduler | Any cron calling `GET /api/cron/tick` (`OD-T05`) | Time limits (BR-08, BR-09, BR-12) and webhook reconciliation. |
| Trustless Work API v2 | External service (beta, testnet) | Builds escrow transactions, relays signed ones, exposes the read-model, sends signed webhooks. |
| Stellar network | Blockchain | Holds the asset in custody and settles it. Authoritative for custody. |

## 2. Where truth lives

| Fact | Source of truth | Consequence |
| --- | --- | --- |
| Where the asset is | Stellar (escrow contract) | No deposit, release or return is claimed without a chain-authoritative read (`OD-T11`). |
| Escrow details and history | Trustless Work, fetched by `contractId` (`OD-T19`) | Never copied to our database. The read-model is eventually consistent: good for display and reconciliation, not for final decisions. |
| Order state and history | Platform database | Every state change writes the new state and a history entry (actor, time) together (BR-16). |
| Payment between people | Nobody (off-chain) | The platform records notices and confirmations; it never verifies or carries fiat. |
| Who the user is | The wallet signature behind the session | Cavos `userId` and email are client claims; not used for authorization. |
| Business rules | `docs/product/business-context.md` | Code encodes them once, in `src/domain/`. |

## 3. State changes

Every transition follows the same path, so no code path can skip a rule:

1. **UI** calls a feature hook; the hook calls a feature service.
2. **Service** calls a route handler under `src/app/api/`.
3. **Route handler** checks the session, same-origin and that the caller holds the role
   allowed for this transition (`product/domain-model.md` §4).
4. **Domain** (`src/domain/`) checks the transition against the §5 table and the rule
   guards. Rejections are typed errors, never silent no-ops.
5. **Escrow step** (when the transition needs one): the server builds the transaction,
   the actor signs it in their wallet, the server verifies and relays it
   (`escrow-integration.md` §6).
6. **Confirmation**: the on-chain effect is confirmed by polling, webhook or
   reconciliation, whichever first.
7. **Persistence** writes the state and the history entry in one transaction.

The client is never trusted for a transition. The scheduler and the webhook processor go
through the same domain check, as actor `platform`.

```mermaid
sequenceDiagram
  participant U as Actor wallet
  participant B as BFF route
  participant D as src/domain
  participant T as Trustless Work API
  participant S as Stellar
  U->>B: request action (session)
  B->>D: actor + transition check
  B->>T: build action
  T-->>B: unsignedXdr, txHash
  B-->>U: unsignedXdr
  U->>B: signedXdr
  B->>B: hash = stored txHash?
  B->>T: send-transaction
  T->>S: submit
  T-->>B: txHash, code
  S-->>T: events
  T-->>B: signed webhook / read-model
  B->>D: confirm effect
  B->>B: write state + history (one transaction)
```

## 4. Source layout (target)

```text
src/
├── app/                  # Routes only: compose feature views, no business logic
│   ├── page.tsx          # F-08 landing: static, no wallet provider
│   ├── (wallet)/         # Layout with CavosProvider; its pages are `noindex`
│   │   ├── (auth)/       # /login, /signup
│   │   └── (app)/        # Session required: market, orders, dashboard, profile, arbiter
│   └── api/              # Route handlers (BFF): session, permissions, domain call
│       ├── cron/tick/                 # Scheduler entry, protected by CRON_SECRET
│       └── webhooks/trustless-work/   # Public, signature-verified webhook receiver
├── domain/               # Pure P2P rules: states, transitions, guards, money, distributions, payment methods. No React, no I/O
├── features/
│   ├── landing/          # F-08
│   ├── auth/             # F-01 identity and wallet
│   ├── profile/          # F-11 profile and payment accounts
│   ├── offers/           # F-02
│   ├── orders/           # F-03 state/history, F-05 notice/confirmation/chat, F-06 cancellation
│   ├── custody/          # F-04 deposit and escrow panel; F-05 release
│   ├── evidence/         # F-14
│   ├── disputes/         # F-07
│   └── dashboard/        # F-10
├── proxy.ts              # Tells the layouts the requested path
├── components/
│   ├── ui/               # shadcn/ui primitives (generated)
│   └── shared/           # App-wide components (Logo, NoData, links, list filters)
├── providers/            # Cross-feature providers (theme, query client, wallet)
├── hooks/                # Cross-feature hooks only (useWallet, useWalletReadiness, usePaymentAccounts)
├── helpers/              # Pure shared helpers (*.helper.ts)
├── server/               # Server-only use cases shared by routes, webhooks and scheduler (payment accounts, offers, orders, transitions, confirmation, escrow panel)
├── lib/                  # Infrastructure: env, http client, logger, encryption, Stellar network, utils
│   ├── api/              # Route handler wrapper: request id, logs, errors, audit log, same origin, body
│   ├── auth/             # Challenge, wallet signature, session (server-only)
│   ├── schemas/          # Zod schemas shared by a form and its endpoint
│   ├── db/               # Prisma client (schema and migrations in prisma/)
│   ├── storage/          # S3-compatible client (OD-T18)
│   └── trustless-work/   # Server-only escrow adapter and platform signer (OD-T10)
└── types/                # Shared types (@/types)
```

Each feature follows `FOLDER_LAYOUT.mdc` (`ui/`, `views/`, `hooks/`, `services/`,
`schemas/`, `types/`).

## 5. Dependency rules

- `app/` → `features/*` (public views only) → `domain/`, `lib/`, `helpers/`, `types/`, `components/`.
- `features/A` never imports `features/B` (`FEATURE_BOUNDARIES.mdc`). A screen that needs two is composed in `app/`: the
  market gets the form that accepts an offer as a prop, and the order page gets the escrow panel of `custody` as a prop of
  the order room.
- `domain/` imports only `types/` (enforced by ESLint). It is the only place that knows the transition table
  and how to build settlement distributions.
- `server/` → `domain/`, `lib/`, `helpers/`, `types/`. Only route handlers import it; features reach it over HTTP.
- `components/` and `lib/` never import `features/`.
- `src/lib/trustless-work/` is server-only (`import "server-only"`); no client bundle imports it.

`src/domain/` exists because several features (orders, custody, disputes) must apply the
**same** transition table; duplicating it per feature would let them drift apart.

## 6. Security boundaries

- Secrets are server-only, through `serverEnv`: Trustless Work API key, webhook secret,
  platform wallet and settlement resolver secret keys, database credentials.
- Route handlers that mutate state require a session, same-origin and actor checks
  (`BFF_SECURITY.mdc`). The webhook route is the one public mutating route; its signature
  is its authentication.
- The server relays only transactions it built: a signed XDR whose hash differs from the
  stored `txHash` is rejected.
- Server keys sign only domain-built payloads: disputes for system flows, and
  distributions to the order's own buyer and seller addresses.
- The admin key is cold and never used by the app (BR-07).
- Every mutating route writes an audit entry with its `requestId`, also when it rejects.
- The CSP (`src/lib/csp.ts`) allows only the origins Cavos and Stellar need (CV-18), for every page. It accepts
  inline scripts: nonces would make the static landing dynamic. React escapes the output, and no page renders HTML
  written by users. Keep it that way, or move to nonces.
- `src/proxy.ts` only passes the requested path. Access is decided by `requirePageSession` in the `(app)` layout and
  in each page that reads private data, and by `requireSession` or `requireArbiter` in each endpoint.
  `src/app/api/access.test.ts` fails when a new endpoint is open and not in its public list.
