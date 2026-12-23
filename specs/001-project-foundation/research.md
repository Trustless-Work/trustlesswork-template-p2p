# Research: Project Foundation (F-00)

Checked on 2026-12-23 against `node_modules/next/dist/docs/` (Next.js 16.5.1) and the npm registry.

| # | Decision | Rationale | Alternatives rejected |
| --- | --- | --- | --- |
| R1 | `src/app` with root `public/` and config files | Next.js ignores `src/app` when a root `app/` exists, so the root copy is deleted | — |
| R2 | `serverEnv` is imported from `@/lib/env/server`, `clientEnv` from `@/lib/env` | `server-only` rejects the whole module graph: one shared entry would also break `clientEnv` in the browser | One barrel for both (contradicts the acceptance criterion of #4) |
| R3 | `next.config.ts` imports `src/lib/env/env.ts`, which has no `server-only` | The config runs in plain Node, on `build`, `dev` and `start` | Validation in `instrumentation.ts` (does not cover build) |
| R4 | `emptyStringAsUndefined: true` | A key copied without a value counts as missing | — |
| R5 | Lint bans `process.env` with core ESLint rules | No extra plugin | `eslint-plugin-n` |
| R6 | Vocabulary (states, actors, directions) lives in `src/domain/`; branded primitives in `src/types/` | Issue #6 and architecture §4 win over `.cursor/rules/SHARED_TYPES.mdc` (`docs/README.md`, precedence); the rule is corrected | Declaring states in `src/types/` |
| R7 | `src/domain/` import limit enforced by lint | Runs in CI with no new tool | dependency-cruiser |
| R8 | `form.tsx` is written by hand on top of `Field` | The shadcn Base UI registry ships `form` with no files; the API is the one in `DAPP.mdc` | Radix version (adds a second primitive library) |
| R9 | happy-dom, only in component tests | Works on every Node version the README allows | jsdom (needs Node ≥ 22.22.2) |
| R10 | `QueryProvider` mounts in a `(wallet)` layout | Target layout; keeps the landing page free of it. Route groups do not change URLs | Root layout (forbidden by #5) |
| R11 | `http` methods return `unknown` with no type parameter | `http.get<Order>()` would be a hidden cast | Generic methods |
| R12 | Actions pinned by commit SHA; pnpm version from `packageManager` | One place for the version, same as `Dockerfile.dev` | Version tags |
