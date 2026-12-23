# Quickstart: Profile and payment accounts (F-11)

1. `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm test:db`, `pnpm build`.
2. Sign in with a ready wallet and open `/profile`: short address as name, balances as in the explorer.
3. Save a name, reload, remove it.
4. Add an account of each method. Try a wrong IBAN: the field says it and nothing is saved.
5. Edit one: the details are there. Change them. The list shows the new masked value.
6. Archive one: it leaves the list, and `archivedAt` has a date in the database.
7. `select "detailsCiphertext", label from "PaymentAccount"`: details are not readable. Nor in `AuditLog` or the server log.
8. With another user, `GET`, `PATCH` and archive on the first one's account: 404.
9. Block `horizon-testnet.stellar.org` in the browser and reload: only the balances fail.
10. Sign out from the profile.
