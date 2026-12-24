# Quickstart: Offers (F-02)

Needs the local database and two sessions with a ready wallet.

1. User A opens `/offers/new` without accounts: it asks for one. Add it in the profile and return.
2. A publishes a sell offer. Try first a minimum above the maximum: nothing is stored.
3. The total is above the balance of A: it warns, and publishes.
4. B publishes a buy offer: no account is asked.
5. B opens `/market`: **Buy** has the offer of A, **Sell** has their own, marked. Try each filter and reload.
6. B asks the API to withdraw the offer of A: 404, and it stays active.
7. A tries to archive the account of the offer: refused. A withdraws the offer: it leaves the market, and the account can be archived.
8. Search the bank details, label and account id in every answer of `/api/offers*`: nothing.
9. `pnpm test:db`: simultaneous reservations never pass the total; archive and publish at once never leave an archived account in an active offer.
10. The three pages in light and dark, 1280 and 390 px, without axe errors.
