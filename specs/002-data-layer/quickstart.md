# Quickstart: validate F-09

```bash
cp .env.example .env          # set DATA_ENCRYPTION_KEY: openssl rand -base64 32
docker compose up -d          # wait until db and storage are healthy
pnpm install --frozen-lockfile
pnpm db:migrate
pnpm lint && pnpm typecheck && pnpm test && pnpm test:db && pnpm build
```

| Check | How | Expected |
| --- | --- | --- |
| Services (FR-001) | `docker compose ps`; write a row and a file, `docker compose restart` | Healthy, `127.0.0.1` only, data kept |
| Inside Docker (SC-001) | `docker compose exec app pnpm db:migrate`, then `pnpm test:db` | Both work |
| No drift (FR-004) | `pnpm exec prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code` | Exit 0 |
| Clean clone (FR-003) | Install and build in a fresh copy without `.env`, with the CI variables | Passes |
| Server only (FR-002) | Import `@/lib/db` in a `"use client"` file, `pnpm build` | Build fails |
| Protections (SC-002) | Remove each trigger, check or index from a copy of the migration, `pnpm test:db` | Fails every time |
| Isolation (FR-009) | Row count in `p2p` before and after `pnpm test:db`; a remote `DATABASE_URL` | Unchanged; refuses to run |
| Tracing (SC-003) | A temporary route that rejects; follow its `x-request-id` | Same id in the response, logs and `AuditLog` |
| Configuration (FR-015) | Build with a 16-byte key | Stops and names `DATA_ENCRYPTION_KEY` |
