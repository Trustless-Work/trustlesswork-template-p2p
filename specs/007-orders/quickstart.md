# Quickstart: Orders and state machine (F-03)

Needs the local database, testnet, and two sessions (A, B) with a ready wallet.

1. A publishes a sell offer. B opens `/market`, **Buy**, and accepts it: writes the amount in fiat, then in USDC.
2. An amount above the maximum: the field says so and nothing is sent.
3. B confirms: arrives at `/orders/[id]`. A opens the same address: other text, same conditions.
4. B publishes a buy offer. A accepts it and chooses the account where they are paid.
5. A withdraws the sell offer and edits the account: the order does not change.
6. B opens the dialog on what is left; A lowers it from another browser: confirming says there is not enough.
7. Send the same `POST` twice: the same `id`, one order.
8. A third person opens the order: it does not exist.
9. `/orders`: *Needs my action* first; try each filter and reload.
10. Change the clock of the device: the countdown does not change.
11. Search the bank details in every answer of `/api/orders*`: nothing.
12. `pnpm test:db`: simultaneous orders, transitions and repeated requests.
13. Market dialog, list and order page in light and dark, 1280 and 390 px, without axe errors.
