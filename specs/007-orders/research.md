# Research: Orders and state machine (F-03)

Facts re-checked on 2026-12-23 in the installed packages and in `docs/platforms/`.

| Topic | Decision | Why | Discarded |
| --- | --- | --- | --- |
| Actions | One action per `TransitionReason`; a table gives from, to, actor, deadline and escrow step | The reason already names every arrow of §5, so history and rules share one vocabulary | A second list of action names |
| Simultaneous transitions | `UPDATE … WHERE id AND version`, no lock before | data-model §4. The loser updates zero rows and gets a conflict | `FOR UPDATE`: the loser would continue on a state its person never saw |
| Same escrow transaction twice | Look for a history entry with it, before and after a conflict | No new constraint is needed: the version stops the second write | Ignoring conflicts |
| Moment of an action | `submittedAt` of the escrow transaction, or now | The network can confirm after the deadline what was sent before | Now, always: the state would contradict the chain |
| Only one writer | ESLint rule on `order.*` and `orderTransition.*` writes and raw SQL, with a test, as for `process.env` | CI already runs it | A database trigger: another migration, and it cannot see the actor |
| Repeated request | Unique `Order.idempotencyKey`, made by the browser | It works across processes and lost answers | The browser choosing the order id: it goes on-chain and orders the lists of the other party |
| Migration | Required column without default | No version could create orders, so the table is empty | Nullable: the rule would be optional |
| Copy of payment details | Decrypt from the account and encrypt for `Order`, owner = seller | Values are bound to table, field and owner (data-model §4) | Copy the ciphertext: it could not be read |
| Buyer trustline | `readWallet` on the server, before the transaction | Never wait for the network while holding locks | Trust the browser |
| Needs my action | Two lists: `needsAction=true` and `false` | Each keeps its own cursor, so no order repeats | One order by a calculated column: breaks the cursor |
| Countdown | The answer carries the time of the server; the browser keeps the difference | The clock of the device can be wrong | — |
| Refresh | `refetchInterval` of TanStack Query, off in final states | It already stops in a hidden tab | WebSockets |
| Fiat amount | Fiat to asset rounds down to 7 decimals; the order recalculates fiat from the asset | One direction is the authority (RD-09) | Store what was typed |
| Dialog | Base UI `Dialog`, added to the style guide (§5.12) | #42 asks for one; focus and Escape are solved | A page: loses the filters of the market |
| Market and orders | The route composes them; the market takes a render prop | A feature cannot import another | — |

Trustless Work and Cavos: nothing is signed or sent here.
