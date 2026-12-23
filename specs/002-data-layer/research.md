# Research: Data Layer and Traceability (F-09)

Checked on 2026-12-23 against the Prisma **v7** documentation, `node_modules/next/dist/docs/` (Next.js 16.5.1) and
a throwaway project with Prisma 7.10.1 and PostgreSQL 17. No Trustless Work or Cavos fact is used by this feature.

| # | Decision | Rationale | Alternatives rejected |
| --- | --- | --- | --- |
| R1 | `prisma`, `@prisma/client` and `@prisma/adapter-pg` at `~7.10.1` | npm `latest` is already 8 (`OD-T02`). Prisma 7 needs a driver adapter | `^7` (minor releases of the previous major are not needed) |
| R2 | `prisma.config.ts` reads the address through `src/lib/env/tooling-env-schema.ts`, with an empty fallback | Prisma's own `env()` throws when the variable is missing, so `prisma generate` would break a clean install. `process.env` is banned outside the registry | `env("DATABASE_URL")`; a lint exception for the config file |
| R3 | `.env` is loaded for the CLI with Node's `process.loadEnvFile` | Prisma 7 does not load `.env`. Values already set win, so Docker keeps its own | `dotenv` (extra dependency) |
| R4 | The client is generated on `postinstall`, `dev` and `build`, and ignored by git | `migrate dev` no longer generates it; a clean clone must build. pnpm skips `postinstall` when no package changed, so a pulled schema would keep an old client. It takes 60 ms | Committing generated code |
| R5 | `db:migrate` runs `prisma migrate dev && prisma generate` | Same reason: schema and types never drift | Two commands to remember |
| R6 | `pnpm-workspace.yaml` allows the build scripts of `prisma` and `@prisma/engines` | pnpm 11 fails the install otherwise (`ERR_PNPM_IGNORED_BUILDS`) | — |
| R7 | One client kept on `globalThis` outside production | Documented Prisma pattern for Next.js reloads | — |
| R8 | No bundler configuration | `@prisma/client`, `prisma` and `pg` are in the Next.js automatic external list | `serverExternalPackages` |
| R9 | 5 s connection timeout in the adapter | `pg` waits forever by default; Prisma 6 used 5 s | Default |
| R10 | The SQL of data-model §6 goes at the end of the first migration | Tested: it applies, and Prisma sees no drift, partial index included | A second migration |
| R11 | `BEFORE TRUNCATE` triggers added to the four append-only tables | Tested: the documented triggers stop `DELETE` but `TRUNCATE` empties the table | Leaving the gap |
| R12 | Actors stay lowercase in code and uppercase in the database, with one exhaustive mapping | Both are documented and in use (`src/domain/order.ts`, data-model §5) | Renaming either side |
| R13 | Database tests have their own command, `pnpm test:db`, and database, `p2p_test` | The unit suite stays under 10 s and needs no service. The address is derived from `DATABASE_URL`, and refused unless its host is local | One suite; a second variable |
| R14 | Redaction by key name **and** by value shape | Names catch what we know; shapes catch keys, tokens and envelopes under an unexpected name | Names only |
| R15 | Errors are logged by name, code and stack frames, never their message | Prisma and upstream messages can repeat the arguments of the call | Redacting free text |
| R16 | AES-256-GCM, 12-byte random IV, 16-byte tag, context as additional data, `v1.` prefix | data-model §4 and issue #14; all in Node's crypto | Database-side encryption (the key would reach the database) |
| R17 | OpenSSL installed in `Dockerfile.dev` | `node:22-bookworm-slim` does not include it. Tested: the migration engine guesses the version and warns | Another base image |
| R18 | Money is calculated with `BigInt` units in `src/domain/money.ts` | Exact, no dependency, and usable in the browser. `src/domain` may import only `src/types` | `decimal.js`; Prisma's `Decimal` (server only) |
| R19 | Each fee is rounded down and the receiver gets the remainder | What the public contract source does (TW-FEE-5), so the estimate equals the payment | Rounding the net down: up to two units below what the escrow pays |
| R20 | Payment amount: 2 decimals, half up | Usual rule for bank transfers; the documents did not define one | Half to even |
