# Quickstart: validate F-00

```bash
cp .env.example .env
pnpm install --frozen-lockfile
pnpm lint && pnpm typecheck && pnpm test && pnpm build
```

| Check | How | Expected |
| --- | --- | --- |
| Screens (SC-001) | `pnpm start`, open `/`, `/login`, `/signup` in light and dark, mobile and desktop | Same as before the move |
| Failing test (SC-002) | Break an assertion, `pnpm test` | Non-zero exit |
| Configuration (SC-004) | `NEXT_PUBLIC_STELLAR_NETWORK=mainnet pnpm build`, then the same with `pnpm start` | Stops and names the variable |
| Server isolation | Import `@/lib/env/server` from a `"use client"` file, `pnpm build` | Build fails |
| Lint rules (SC-003) | Read `process.env` outside `src/lib/env/` | `pnpm lint` fails |
| shadcn | `pnpm dlx shadcn@latest add skeleton` | Writes to `src/components/ui/` |
| CI (SC-005) | Open a pull request | Green when clean, red with a failing test |
