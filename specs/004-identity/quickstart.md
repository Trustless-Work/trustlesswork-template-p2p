# Quickstart: Identity and wallet with Cavos (F-01)

Needs the Cavos dashboard configured as in `docs/guides/setup.md` §2 and `NEXT_PUBLIC_CAVOS_APP_ID` in `.env`.

1. `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm test:db`, `pnpm build`.
2. `pnpm dev`, open `http://localhost:3000/market` in a clean browser: it goes to `/login?next=%2Fmarket`.
3. Sign up with each of Google, GitHub and email. Each reaches `/onboarding`.
4. Complete the steps, reload between them, open each explorer link. Continue to `/market`.
5. Open `/onboarding` again: it goes to `/market`.
6. Sign out: `/login` without an expiry message. `curl -i localhost:3000/api/me` gives 401.
7. Sign in, set `revokedAt` in the database and open a section: `/login` explains it and signs in again.
8. Put the wallet address in `ARBITER_WALLET_ADDRESS`, restart: *Disputes* appears. With another user `/arbiter` is 404.
9. Repeat 3–4 in Safari and Firefox. The console shows no blocked content.
10. Remove `NEXT_PUBLIC_CAVOS_APP_ID` and restart: the landing works and `/login` says what is missing.
