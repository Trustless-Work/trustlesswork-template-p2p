# Setup and Deployment

How to run this template locally and deploy it.

> **Status:** this is the target setup. Each part becomes usable when its feature ships; the
> *Since* column says which one. Today [§1](#1-run-the-ui-today) and the database commands work. F-12 verifies
> every step on a clean machine.

## 1. Run the UI today

Needs only [Docker](https://docs.docker.com/get-started/get-docker/), running.

```bash
git clone https://github.com/Trustless-Work/trustlesswork-template-p2p.git
cd trustlesswork-template-p2p
# creates .env with a new DATA_ENCRYPTION_KEY
sed "s|^DATA_ENCRYPTION_KEY=.*|DATA_ENCRYPTION_KEY=$(openssl rand -base64 32)|" .env.example > .env
docker compose up        # http://localhost:3000
```

[`compose.yaml`](../../compose.yaml) starts the app, PostgreSQL and S3-compatible storage. The
[README](../../README.md#run-it-locally) explains each service, the daily commands and how to run
the app outside Docker.

## 2. Accounts you need

| Service | Why | Get |
| --- | --- | --- |
| [Cavos](https://cavos.xyz) | Login and wallets | An app and its `appId` |
| [Trustless Work Backoffice](https://backoffice.trustlesswork.com) | Escrows and webhooks | An API key (testnet) |

Everything runs on **Stellar Testnet**. No real money is needed.

### Cavos dashboard

1. Create an app and copy its ID from **Environments → Production → Environment ID**. It is the **App ID**.
2. **Settings → Callback URLs:** add `http://localhost:3000/login` and
   `http://localhost:3000/signup`. URLs must match exactly, with no trailing slash.
3. **Allowed web origins:** add `http://localhost:3000`.
4. **Environments → Production:** turn on **Social recovery** and save. It is off by default, and without it nobody can
   use their wallet in a second browser. Leave the Google, Apple, Firebase and GitHub fields empty to use Cavos's own.
   This is still testnet: the Stellar network is a separate setting.
5. **Approvals:** keep *Ask the user*.

### Trustless Work Backoffice

1. Connect a wallet, open **API Keys** and generate a key. It is shown once.
2. Webhooks are optional locally (§5).

## 3. Full local setup

```bash
cp .env.example .env                            # then fill it in (§4)
docker compose up -d                            # app, PostgreSQL and storage
docker compose exec app pnpm wallets:create     # creates and funds the platform wallets on testnet
docker compose exec app pnpm db:migrate         # applies the migrations
docker compose exec app pnpm jobs:dev           # keep it open: time limits and reconciliation
```

`jobs:dev` does not exist yet: §6 says which feature adds it.

`pnpm wallets:create` runs only when `.env` says `testnet`. It creates the platform wallet, the
settlement resolver and the admin, funds them with Friendbot and opens the USDC trustline of the
platform wallet. It prints the env lines once on stdout and the public addresses on stderr, and
writes no file. To keep the secrets off the screen, send stdout to a private file outside the repo:

```bash
(umask 077 && pnpm --silent wallets:create > ../wallets.env)
```

Copy the first three lines to `.env`. Store the admin secret offline: the app never needs it.

The escrow settings go together: `TRUSTLESS_WORK_API_KEY`, `PLATFORM_WALLET_SECRET_KEY`,
`SETTLEMENT_RESOLVER_SECRET_KEY`, `ESCROW_ADMIN_ADDRESS` and `ARBITER_WALLET_ADDRESS`. With none
of the first four the app starts and deposits are off; the arbiter address alone still opens the
disputes section. With only some, or with invalid or repeated wallets, the app does not start and
names the variable.

**Changing a platform wallet.** Orders do not store the platform wallets: every deposit check compares
the escrow with the wallets configured now. Before you change `PLATFORM_WALLET_SECRET_KEY`,
`SETTLEMENT_RESOLVER_SECRET_KEY`, `ESCROW_ADMIN_ADDRESS` or `ARBITER_WALLET_ADDRESS`, finish or drain the
open deposits (orders in `CREATED` with an escrow). Otherwise a correct escrow fails its check
(`CONFIG_MISMATCH`, an audit entry), the order stays `CREATED`, and it is cancelled at its deposit
deadline with the balance returned to the seller.

**First trade.** Use two browsers (or one normal and one private window) with two different
accounts:

1. Sign in with both and finish the onboarding.
2. Get testnet USDC for the seller from the [Circle faucet](https://faucet.circle.com/) (choose Stellar).
3. Seller: add a payment account and publish a sell offer.
4. Buyer: accept it. Seller: deposit. Buyer: mark it as paid. Seller: confirm and release.

To try a dispute, sign in with a third account, copy its address from the account menu into
`ARBITER_WALLET_ADDRESS` and restart, **before** creating the order.

## 4. Environment variables

[`.env.example`](../../.env.example) lists all of them, with working local values where possible.
Inside Docker, `compose.yaml` replaces `DATABASE_URL` and `S3_ENDPOINT` with the service names.

`.env` is never committed. The app refuses to start when a required value is
missing or invalid, and names it.

| Variable | Secret | Meaning | Since |
| --- | --- | --- | --- |
| `NEXT_PUBLIC_APP_URL` | no | Public URL, e.g. `http://localhost:3000` | now |
| `NEXT_PUBLIC_STELLAR_NETWORK` | no | `testnet` | now |
| `DATABASE_URL` | **yes** | PostgreSQL connection string | now |
| `DATA_ENCRYPTION_KEY` | **yes** | 32 bytes in base64: `openssl rand -base64 32`. **Losing it makes payment details unreadable.** | now |
| `NEXT_PUBLIC_CAVOS_APP_ID` | no | Cavos App ID. Optional to start; required to sign in | now |
| `NEXT_PUBLIC_CAVOS_APP_SALT` | no | Any fixed text, e.g. `my-p2p`. **Never change it once users exist:** they would get empty wallets. | now |
| `NEXT_PUBLIC_CAVOS_ENVIRONMENT` | no | The environment whose ID you copied: `production`. Another one answers *Invalid App ID* | now |
| `TRUSTLESS_WORK_API_URL` | no | `https://beta.api.trustlesswork.com` | F-04 |
| `TRUSTLESS_WORK_API_KEY` | **yes** | From the Backoffice, `<id>.<secret>` | F-04 |
| `ESCROW_ASSET_CODE`, `ESCROW_ASSET_ISSUER` | no | Testnet USDC (issuer in `platforms/trustless-work.md`, TW-ENV-5) | now |
| `PLATFORM_FEE_PERCENT` | no | Your fee, a whole percent from `0` to `99`, e.g. `1`. Trustless Work refuses decimals (TW-API-7). Required | now |
| `PLATFORM_WALLET_SECRET_KEY` | **yes** | Platform wallet | now |
| `SETTLEMENT_RESOLVER_SECRET_KEY` | **yes** | Returns funds on cancellations | now |
| `ESCROW_ADMIN_ADDRESS` | no | Admin public address | now |
| `ARBITER_WALLET_ADDRESS` | no | Address of the arbiter's account. It opens the disputes section | now |
| `TRUSTLESS_WORK_WEBHOOK_SECRET` | **yes** | `whsec_…` | F-13 |
| `CRON_SECRET` | **yes** | Protects the scheduler route: `openssl rand -hex 32` | F-13 |
| `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET` | no | File storage: endpoint URL (`http(s)://…`, always path-style), region, a **private** bucket. Required | now |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | **yes** | File storage credentials, limited to that bucket. Required | now |

## 5. Webhooks locally

Trustless Work needs a public HTTPS URL. Without one the app still works: polling and the
reconciliation job confirm the same events, a little later. To receive real webhooks:

1. Open a tunnel to port 3000, for example `cloudflared tunnel --url http://localhost:3000`.
2. In the Backoffice: **Webhooks → Add webhook endpoint**, with
   `https://<your-tunnel>/api/webhooks/trustless-work`, network testnet and all `escrow.*` events.
3. Copy the secret (shown once) to `TRUSTLESS_WORK_WEBHOOK_SECRET` and restart.

`pnpm webhooks:test` sends a signed test event without any tunnel or escrow.

Keep using `http://localhost:3000` in the browser. Opening the app through the tunnel requires
registering that URL in Cavos too.

## 6. Commands

With Docker, put `docker compose exec app` before each one.

| Command | Purpose | Since |
| --- | --- | --- |
| `pnpm dev`, `pnpm build`, `pnpm start` | Develop, build, serve | now |
| `pnpm lint`, `pnpm typecheck`, `pnpm format` | Code quality | now |
| `pnpm test`, `pnpm test:watch` | Tests that need no service | now |
| `pnpm test:db` | Tests that need the local database and storage. They create `p2p_test` again on each run, next to your data, write files only to the bucket `p2p-evidence-test`, and refuse a remote server or storage | now |
| `pnpm test:links` | External links of the landing page. Needs network; runs weekly in GitHub Actions | now |
| `pnpm db:migrate`, `pnpm db:deploy`, `pnpm db:studio` | Create/apply migrations, apply in production, browse data | now |
| `pnpm wallets:create` | Create and fund the platform wallets (testnet only) | now |
| `pnpm orders:lift-hold <orderId> --reason <text> [--apply]` | Lift an integrity hold after checking the chain ([`operations.md`](operations.md#lift-a-hold)) | now |
| `pnpm jobs:dev`, `pnpm webhooks:test` | Local scheduler; test webhook | F-13 |

## 7. Deploy

The app is a standard Next.js server plus PostgreSQL, S3-compatible storage and something that
calls one URL every minute. No provider is mandatory.

1. **Database:** create a PostgreSQL database. For serverless hosting use a pooled connection.
2. **Storage:** create a **private** bucket and credentials limited to it. The bucket must block public
   access: files are served only through the app, which checks who asks.
   - **AWS S3:** keep *Block all public access* on (bucket and account), no bucket policy, no ACLs.
     `S3_ENDPOINT=https://s3.<region>.amazonaws.com`.
   - **Cloudflare R2:** buckets are private by default; do not connect a public domain or enable the
     `r2.dev` URL. `S3_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com`, `S3_REGION=auto`.
   - **Supabase Storage:** create the bucket with *Public bucket* off and use its S3 access keys.
     `S3_ENDPOINT` is the endpoint shown in the project's Storage settings (S3 connection).

   The local `adobe/s3mock` checks no credentials and lets anyone who reaches its port read files, so
   `compose.yaml` binds it to `127.0.0.1` only. It is not a storage for real data.
3. **Secrets:** set every variable from §4 in the host. Use new wallets and keys per
   environment. Never reuse the local ones.
4. **Migrations:** run `pnpm db:deploy` before each release.
5. **Deploy** the app (Vercel, or any host that runs `pnpm build && pnpm start`).
6. **Cavos:** register the production origin and callback URLs. Preview deployments with
   changing domains cannot sign in unless each domain is registered.
7. **Webhook:** register `https://<domain>/api/webhooks/trustless-work` in the Backoffice.
8. **Scheduler:** call `GET /api/cron/tick` every minute with
   `Authorization: Bearer <CRON_SECRET>`. Vercel Cron works if your plan allows
   one-minute schedules; any external cron service works too.
9. **Check:** sign in, run one full trade, and confirm the webhook shows as processed.

**One database per environment and per network.** `NEXT_PUBLIC_*` values are fixed at build
time: rebuild after changing them.

**Mainnet is not supported.** Trustless Work v2 is testnet only and unaudited, and two
decisions are open (`OD-T13` key custody, `OD-T17` network fees).

## 8. Problems

| Symptom | Cause |
| --- | --- |
| `redirect_uri is not registered for this app` | Callback URL missing in Cavos, or not identical |
| `kit/vault: add <origin> to this app's allowed web origins` | Origin missing in Cavos |
| The sign-in page says "Sign-in is not configured" | `NEXT_PUBLIC_CAVOS_APP_ID` is empty |
| `Refused to connect` or `Refused to frame` in the browser console | A new external service: add its origin in `src/lib/csp.ts` |
| 403 `ORIGIN_NOT_ALLOWED` | The browser address is not `NEXT_PUBLIC_APP_URL` |
| `This email provider is not supported yet` | Email login only reaches Gmail, Outlook, Proton and similar; use Google or GitHub |
| A user has a new, empty wallet | `appId`, `appSalt` or the GitHub OAuth app changed |
| `STELLAR_TX_INSUFFICIENT_BALANCE` | The signer has no XLM: repeat the onboarding |
| `STELLAR_TX_TOO_LATE` | The signature took too long: try again |
| `ESCROW_RECEIVER_TRUSTLINE_MISSING` | The buyer has no USDC trustline |
| Everything on-chain disappeared | Stellar Testnet was reset: create new wallets and a new database |

## 9. Change the currencies and payment methods

The catalog is one file, [`src/domain/payment-method.ts`](../../src/domain/payment-method.ts). The form, the API and the lists
read it: nothing else changes.

1. Add the method to `PAYMENT_METHODS`: a code, a name, its currencies and its fields. Each field has a label, a valid example for
   its placeholder, how to clean what people paste, and what makes it invalid.
2. Set `identifiedBy` to the field that people recognize the account by. Lists show it masked.
3. For a new currency, add it to `FIAT_CURRENCIES` too.
4. Add its valid and invalid examples to `payment-method.test.ts`.

Codes are stored in accounts, offers and orders. **Once there are users, never rename or remove a code or a field.** The checks
only cover the format: they do not prove that an account exists or whose it is.
