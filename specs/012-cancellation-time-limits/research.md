# Research: Cancellation and time limits (F-06)

Facts checked on 2027-01-01 against `docs/` (business context v1.4.0, `decisions.md`, `escrow-integration.md`,
`platforms/trustless-work.md`), the code on `develop` 4eaba64, the F-13 and F-05 specs, and live calls to the Trustless
Work beta API on Stellar testnet (§2–§5). Each fact names its source. "Measured" means seen on testnet in this research.

## 1. What already exists (reused, not rebuilt)

| Piece | Where | F-06 use |
| --- | --- | --- |
| State rules | `src/domain/order-state-machine.ts`: `BUYER_CANCELLATION` (`CREATED`, `IN_CUSTODY`), `SELLER_CANCELLATION` (`CREATED`), `DEPOSIT_TIMEOUT`, `PAYMENT_TIMEOUT` (after deadline → `CANCELLED`), `CONFIRMATION_TIMEOUT` (after deadline → `IN_DISPUTE`), `DECLARATION_MISSING`, `SETTLEMENT_PENDING`; `DEPOSIT_WINDOW_MINUTES = 15`, `CONFIRMATION_WINDOW_MINUTES = 60` | Unchanged, except the open point of §8.2 |
| The lock | `checkTransition`: with `settlementIntent` set, only that same action passes; everything else is `SETTLEMENT_PENDING`. `actionsOf` returns nothing. `recheckDeposit` does nothing (`src/domain/deposit.ts`) | #76 "no other action while it settles" |
| Proof rule | `escrowStepOf`: every cancellation is proven by a `RESOLVE_DISPUTE`; not required when cancelling from `CREATED` | Cancel without deposit = no transaction |
| One writer | `moveOrder` (`src/server/order-transitions.ts`): state, version, deadlines, history, money rows and returned liquidity in one DB transaction; refuses a held order; reads the declaration from `CancellationDeclaration` | Every F-06 move |
| Build, write-ahead, send, confirm by hash | `storeBuilt`, `claimAndSend`, `confirmEscrowTransaction` (`src/server/escrow-transactions.ts`) | The platform's dispute and the resolver's resolve |
| Server signing | `platformSubmit` (`src/server/platform-signer.ts`): signs only a `BUILT` platform row whose decoded XDR is exactly the expected call; alerts `PLATFORM_BUILD_UNEXPECTED` otherwise. Reads only `SETTLEMENT_RESOLVER_SECRET_KEY` today | Gains `PLATFORM_WALLET_SECRET_KEY` and two call checks (dispute, resolve) |
| Money rows of a resolve | `movementsOf` (`src/domain/money-movements.ts`): `RESOLVE_DISPUTE` credits to the seller → `RETURN_TO_SELLER`, plus `PROTOCOL_FEE` and `PLATFORM_FEE` checked to the stroop; gross = whatever left the escrow | Matches the measured resolves (§3) with no change |
| F-05 hook | `confirmOpenSteps(orderId, "MARK_PAID" \| "APPROVE_AND_RELEASE")` (`src/server/payment-notice.ts`) | Called before the payment and confirmation timeouts |
| F-04 hook | `confirmEscrowTransaction` on a `SUBMITTED` `FUND`; `recheckDeposit` moves with the fund's `submittedAt` | Called before the deposit timeout |
| Scheduler | `runTick` (`src/server/scheduler.ts`): transactions → events → orders (closed share 1, then open, then closed), budget 30 Trustless Work calls, no order starts with fewer than 5 left, 429 pause | New limits step (§7) |
| Outside actions | `classifyOutsideAction` (`src/domain/outside-action.ts`): any action of the platform's keys not sent by the app → alert and hold; a party's dispute refused by the state rule → alert, no hold (`OD-B19`) | A party dispute during a settlement is refused by the lock (§8.3) |

**Schema check: no migration needed.** `Order.settlementIntent` (enum `BUYER_CANCELLATION`, `SELLER_CANCELLATION`,
`DEPOSIT_TIMEOUT`, `PAYMENT_TIMEOUT`) and `settlementIntentAt` exist (`prisma/schema.prisma`, migration `init`).
`CancellationDeclaration` exists (`orderId` unique, `buyerId`, `textVersion` VARCHAR(16), `declaredAt`). `EscrowAction` has
`DISPUTE` and `RESOLVE_DISPUTE`; `MoneyMovementKind` has `RETURN_TO_SELLER`; `TransitionReason` has every reason; the three
deadline indexes `[state, *DeadlineAt]` exist. `Dispute.reason` has `PARTY_DISPUTE` and `CONFIRMATION_TIMEOUT`, not
`CANCELLATION`: correct, because a cancellation never opens a `Dispute` row (the order never shows `IN_DISPUTE`, `OD-T04`).
The confirmation timeout writes a `Dispute` row with reason `CONFIRMATION_TIMEOUT` and `openedByRole` `PLATFORM`
(`openedById` null, as the schema comment says). No code writes `Dispute` rows yet; F-06 writes only this one. The
recommended G-15 option (§9) needs no migration either: the history already holds actor, reason and time.

**Missing today:** adapter builds for `dispute` and `resolve-dispute`; the platform wallet key in the signer; the
cancel route; the limits step of the scheduler; the move of a platform `DISPUTE` (`applyStepEffect` maps `DISPUTE` only
to `PARTY_DISPUTE` and refuses a `PLATFORM` signer, `partyOf`); the screens.

## 2. Trustless Work calls (measured 2027-01-01 on testnet)

Harness: `scratchpad/e2e-f06/run.cjs` (chmod 700 folder, keys never printed). Throwaway Friendbot wallets: seller
`GBB7HRHD4ENP7F7FH4J7TXY3WK6OVGEZC6XFDCIJ22EEQABDC5VGSCBP`, buyer `GBYQ6IRVQDFGW6PCZMPKYXXG7ZYH3H3C2TPQLROWU2OUZFOSK5FAFUVF`. Every escrow was deployed with the **app's deploy configuration**
(`buildEscrowConfig`): seller signer, approver and release signer; buyer receiver and service provider; resolvers
`[arbiter, settlement resolver]`; the platform wallet and admin of `.env`; `platformFee` 1; trustline the USDC SAC
`CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`; one milestone, target 1. The platform keys of `.env` signed only on these test escrows.

| Step | Endpoint | Payload | Decoded call (the XDR Trustless Work built) | Network fee (`fee_charged`, stroops) |
| --- | --- | --- | --- | --- |
| Dispute (platform wallet) | `POST /escrow/single-release/v2/dispute` | `{ contractId, signer: <platform>, reason: "CANCELLATION <id>" }` | `dispute_escrow(platform, "CANCELLATION <id>")`, source the platform wallet | 10 106 (E1, E3), 11 923 (E5, a longer reason); max fee 15 780–17 864 |
| Resolve (settlement resolver) | `POST /escrow/single-release/v2/resolve-dispute` | `{ contractId, disputeResolver: <resolver>, distributions: [{ address: <seller>, amount: <balance> }] }` | `resolve_dispute(resolver, GDDL743M3SOW6GN4HOAKU5ACA7QN36ERFBXNHY5BS7HOR2DPOSGMRCYF, { <seller>: <balance in stroops> })`: the second argument is the Trustless Work fee address | 17 687–17 693; max fee ≈ 22 910 |
| Withdraw after a resolve (resolver) | `POST /escrow/single-release/v2/withdraw-remaining-funds` | as the resolve | `withdraw_remaining_funds(resolver, GDDL743M3SOW6GN4HOAKU5ACA7QN36ERFBXNHY5BS7HOR2DPOSGMRCYF, { <seller>: <balance> })` | 17 714 |
| Send | `POST /stellar/send-transaction` | `{ signedXdr }` | — | — |

Answers of the send: `200 { txHash, ledger, code: "STELLAR_TX_SUBMITTED", message }`, with the messages "The escrow has
been disputed.", "The dispute has been resolved.", "The remaining funds have been withdrawn.". Time bound of each build:
about 300 s (`maxTime`), as for every other build (`specs/008-custody/research.md`).

### Runs

| Escrow | Contract | What | Hashes |
| --- | --- | --- | --- |
| E1 | `CDIRELCT2LJWCEB5MW5RUPSNOIXM7LBWJ5XPU23DMYLKRQXV6COMJML4` | Fund 1.2340206 → platform dispute → resolve built → extra fund 0.01 → stale resolve sent → fresh resolve → resend → late fund 0.02 → withdraw | deploy `46f6aa6a08823cc824e0540a6dc755608545a193a5b9e4ad033723821f1c4728`, fund `e5b633c2e2f46b48458feb922da318968baeda43c2c24506ba50b67824a4ec73`, dispute `a4ba46bfd84063f4fc69be6316ead7aa6dfddf72b76d3c5e43ce9656130d8560`, extra fund `6f3ca5fd5d034319af8b9199d6680dabc6118245c4fb83c290a7d7045f7e4f40`, stale resolve `236f3ad42287a5676e6cff2fb277a40fdb4ffec5e8abc9a3bda29ffd746bde37` (FAILED), resolve `604d0e1b7f18ed3e3caf85e42deeab12e3449c50a672f10380b1e093449c4b46`, late fund `c4b13dff0c027e37a6a98ff3d8e507878b4d921f9c288bc208768dead10ab00f`, withdraw `94e8e7c0d98bd6c1742046b012728905ae075d090d4bdd941e37ccd3d413e1fc` |
| E2 | `CAB5ECZ3WPN7S5IN2UOLW6EAYZPH4TRZ63GQQPAFPVXLFL7QDFKXHNAC` | Fund 0.5 → **buyer** disputes from the wallet → platform dispute build → resolver resolves | buyer dispute `9afca5998d850979252b41b18b9e099e01fa16dd9323ae7e0af1278cb1492284`, resolve `e3e5e0e86271a3818384282c90ac355776951f2164a875adce7177c554128c10` |
| E3 | `CAFRUE4YJIFMTOWWL3FLBCKNXWYDCOGUP32EFIGKANTWMSYC4HOQISDM` | Deploy without funds → resolve at 0 → platform dispute at 0 → fund 0.03 on the disputed escrow → resolve | dispute `d1d29bb7caff28a8a49352ae4eaabfa6d793cee22a62d67711a51e95c44b55a2`, fund `42022cd3060e942ee899b1f6154cb0e40491fe10054af85f28111aafb952e0c9`, resolve `2d8b1f8d747cee5992cba44166c2f4b1c5c7e823cb9a60621e12f448860b2dff` |
| E4 | `CCZNNPZBLWVQAXYP6G37SQFLGDOTHVSE7Z7TXXHCOBACM53WXC6M5ET6` | Fund 1 → seller's approve-and-release → platform dispute build → resolve build | release `3c4feab71a41f3bf44bbf28283c5f5f6beeea0156adf3573eca68059e13c2b3b` |
| E5 | `CCXZXNRRBKGAZGGBI6EHIG4WGAG4U2S6SQM3NSJ7D4II4MQCBOL2NJ7R` | Fund 1 → platform dispute (`CONFIRMATION_TIMEOUT`) → seller's release build → resolve | dispute `204e019d530003d94601a3b28ee4b4d5d5d9b19ea97a8c40c75c7cda48e70708`, resolve `f537f40f81fcff4b02f238301fd0bfbe5d6cd33749e901c981c3827452d12d3e` |

Every other transaction of the runs, in full (network fee in stroops where it was read):

| Escrow | Step | Hash |
| --- | --- | --- |
| setup | seller trustline | `19fb974f6aee0f4490120b3070725d114b250edaba68b36aa01faa41a8f5c85c` |
| setup | buyer trustline | `63447fc4f18c6b2208da8eefd8e52ffa15fc5ce0c1632f8b818056a8170e654b` |
| setup | USDC path payment to the seller | `83715be3e9df0c4bc8870e53ca4a78468511778a7dcfe57f58c2766f6d3308ca` |
| E1 | deploy (368 321) | `46f6aa6a08823cc824e0540a6dc755608545a193a5b9e4ad033723821f1c4728` |
| E1 | fund (253 636) | `e5b633c2e2f46b48458feb922da318968baeda43c2c24506ba50b67824a4ec73` |
| E1 | platform dispute (10 106, ledger 6561523) | `a4ba46bfd84063f4fc69be6316ead7aa6dfddf72b76d3c5e43ce9656130d8560` |
| E1 | stale resolve, FAILED `#17` (14 895, ledger 6561525) | `236f3ad42287a5676e6cff2fb277a40fdb4ffec5e8abc9a3bda29ffd746bde37` |
| E1 | resolve (17 688, ledger 6561526) | `604d0e1b7f18ed3e3caf85e42deeab12e3449c50a672f10380b1e093449c4b46` |
| E1 | withdraw (17 714) | `94e8e7c0d98bd6c1742046b012728905ae075d090d4bdd941e37ccd3d413e1fc` |
| E2 | deploy | `2b21776390d77f3c6752e2064b63f7ea30bbd57da1086220d4d18e9b388798a1` |
| E2 | fund | `cde91ef57ea614364e30ee8faa727afb6d7518fa378c5c085054dd15f64a314d` |
| E2 | buyer dispute (10 106) | `9afca5998d850979252b41b18b9e099e01fa16dd9323ae7e0af1278cb1492284` |
| E2 | resolve (17 687) | `e3e5e0e86271a3818384282c90ac355776951f2164a875adce7177c554128c10` |
| E3 | deploy | `debed62f5a2f8af43022115519f23bca72b36eacaf7673100aa6e0f84707afb3` |
| E3 | platform dispute (10 106) | `d1d29bb7caff28a8a49352ae4eaabfa6d793cee22a62d67711a51e95c44b55a2` |
| E3 | resolve (17 687) | `2d8b1f8d747cee5992cba44166c2f4b1c5c7e823cb9a60621e12f448860b2dff` |
| E4 | deploy | `fbc4df278e5f1e97db567d67afdf0ae70553c6b70312e39189caeca85debe1f5` |
| E4 | fund 0.02 | `1d4a4c27b32dec6d92b2db525af035e48950b409f2c59ef8deb1321a9c74907d` |
| E4 | fund 0.98 | `3dd48c9da607a68218e3bb3b78c8a94c97ae8f3fd885a8c8fb04b4fd435b1955` |
| E5 | deploy | `7ace338b2211ab284c418b8e57253e81e482e4e7cf39c8ad79d70affcf379de8` |
| E5 | fund | `895537b82f0d5f9799a8610133d05e811ef5d205fcc5851498e6fb20330d554a` |
| E5 | platform dispute (11 923) | `204e019d530003d94601a3b28ee4b4d5d5d9b19ea97a8c40c75c7cda48e70708` |
| E5 | resolve (17 693) | `f537f40f81fcff4b02f238301fd0bfbe5d6cd33749e901c981c3827452d12d3e` |

Every escrow ends with balance 0. Nothing reached the local database (no `WebhookEvent` row for these contracts).

## 3. Fees and rounding of a resolve (measured)

Horizon credits of each resolve, whole balance to the seller, platform fee 1 %:

| Resolve | Gross (balance) | Protocol 0.3 % | Platform 1 % | Seller |
| --- | --- | --- | --- | --- |
| E1 `604d0e1b7f18ed3e3caf85e42deeab12e3449c50a672f10380b1e093449c4b46` | 1.2440206 | 0.0037320 (exact 0.00373206**18**) | 0.0124402 (exact 0.01244020**6**) | 1.2278484 |
| E2 `e3e5e0e86271a3818384282c90ac355776951f2164a875adce7177c554128c10` | 0.5000000 | 0.0015000 | 0.0050000 | 0.4935000 |
| E3 `2d8b1f8d747cee5992cba44166c2f4b1c5c7e823cb9a60621e12f448860b2dff` | 0.0300000 | 0.0000900 | 0.0003000 | 0.0296100 |
| E5 `f537f40f81fcff4b02f238301fd0bfbe5d6cd33749e901c981c3827452d12d3e` | 1.0000000 | 0.0030000 | 0.0100000 | 0.9870000 |
| Withdraw E1 `94e8e7c0d98bd6c1742046b012728905ae075d090d4bdd941e37ccd3d413e1fc` | 0.0200000 | 0.0000600 | 0.0002000 | 0.0197400 |

- Each fee is rounded **down** to 7 decimals and the seller gets the remainder, exactly as a release (TW-FEE-5, `RD-09`).
  Fees + seller = gross, to the stroop, in every row. `calculateSettlement` and `movementsOf` give these numbers.
- The resolve takes both fees on the **whole balance**, including any excess: a cancellation returns
  `balance − fees(balance)`. BR-02 v1.2.0 and `OD-B12` already say so.
- The `tw_disp_resolve` event shows the seller's **net** amount in `distributions` (1.2278484, not 1.2440206),
  `trustlessWorkFee` in stroops (`"37320"`) and `platformFee` in an odd unit (`"1244.02"`). The money rows come from the
  Horizon effects, never from this payload.

## 4. Events and reads after each step (measured)

| After | On-chain escrow (`GET /escrow/single-release/v2/{id}`) | Balance (`escrow-balances`) | Read-model (`GET /escrows/{id}`) | Event (`/escrows/{id}/events`) |
| --- | --- | --- | --- | --- |
| Fund | `dispute: { isDisputed: false, resolved: false, reason: "" }`, `released: false` | = funded, at once | `active`, right | `tw_fund` (`funder`) |
| Platform dispute | `isDisputed: true`, `reason` = our string | unchanged | still `active` a few seconds later | `tw_dispute`, `payload.signer` = platform wallet |
| Resolve | `isDisputed: false`, **`resolved: true`**, `reason` kept, `released: false` | 0, at once | still `disputed` with the old balance for tens of seconds | `tw_disp_resolve`, `payload.disputeResolver` = resolver |
| Withdraw after resolve | as resolve | 0 | `active` with balance 0.01974: wrong | `tw_withdraw` appeared later |

- **`isDisputed` goes back to `false` after a resolve**; `resolved` stays `true` for good. The chain reads (on-chain
  escrow and balances) change in the ledger of the transaction; the read-model lags and can be wrong for a while. So every
  decision reads the chain (`OD-T11`), as F-13 does.
- The milestone status stays `pending` through dispute and resolve; `released` stays `false` after a resolve. "Resolved"
  is its own flag.

## 5. Edge cases (measured)

| Case | Result | Consequence for F-06 |
| --- | --- | --- |
| **Balance changes between build and send** (E1): resolve built for 1.2340206, then 0.01 deposited, then the old resolve sent | Send answers `422 STELLAR_TX_OPERATION_FAILED` (`txCode tx_failed`); the transaction **lands as FAILED** in ledger 6 561 525 (contract error `#17`: the contract read the balance 12 440 206 and the distribution did not match). The resolver still paid 14 895 stroops. Escrow unchanged, still disputed | Read the balance right before the build. A `FAILED` resolve ends by hash like any other; the next attempt reads the balance again and builds again. The cost of a lost race is one network fee, never money |
| **Deposit on a disputed escrow** (E1, E3) | `fund` builds and lands while disputed | Anyone can change the balance during a settlement. The resolve must follow the chain balance, and a failed one retried |
| **Escrow already disputed by a party** (E2) | Platform `dispute` build: `409 ESCROW_ALREADY_IN_DISPUTE`. The settlement resolver **can resolve a dispute the buyer opened**: 100 % to the seller, landed | Skip our own dispute when the chain reads `isDisputed` and go to the resolve, when the rules say the cancellation goes on (§8.3) |
| **Resolve sent twice** (E1): the same signed XDR again after it landed | `200 STELLAR_TX_SUBMITTED`, same hash, same ledger; nothing moved again | The send's answer proves nothing (as TW-TX-9); only the hash lookup does. One sequence number: it cannot act twice |
| **A second resolve built after the resolution** (E1, E4) | `409 ESCROW_NOT_IN_DISPUTE` | A repeated settlement step is refused at build; the step reads the chain first and finds `resolved` |
| **Dispute after a resolve** (E1) | `409 ESCROW_ALREADY_RESOLVED` | New code, not in the docs' error list |
| **Dispute on a released escrow** (E4) | `409 ESCROW_ALREADY_RELEASED` | A confirmation timeout that finds the escrow released does nothing (the seller's release won) |
| **Seller's release on a disputed escrow** (E5) | Build refused: `409 ESCROW_OPENED_FOR_DISPUTE_RESOLUTION` | Once the platform's dispute lands, no release can follow; the arbiter decides (BR-12, BR-14). New code |
| **Dispute of an unfunded escrow** (E3) | Allowed: lands with balance 0 | A cancellation in `CREATED` with balance 0 needs no on-chain step at all |
| **Resolve at balance 0** (E3) | `422 ESCROW_AMOUNTS_TO_TRANSFER_SHOULD_BE_POSITIVE`; an empty `distributions` is `400 BAD_REQUEST` | Balance 0 → no resolve. A disputed escrow with 0 stays disputed; a later deposit can still be resolved |
| **Withdraw after a resolve** (E1) | Works: `withdraw_remaining_funds` to the seller, both fees (0.02 → 0.0197400) | A deposit that arrives after a cancellation with custody can be returned like an excess (§8.5) |

Not measured: the platform wallet without XLM. Documented: the send is refused with `STELLAR_TX_INSUFFICIENT_BALANCE`
(TW-TX-6); `specs/008-custody/research.md` §2 ends such a row only by the network (`EXPIRED` after `maxTime`).

## 6. What the platform pays, and missing keys or XLM

- Per cancellation with custody: one dispute (≈ 0.0010 XLM, platform wallet) and one resolve (≈ 0.0018 XLM, settlement
  resolver), ≈ 0.0028 XLM in all. A resolve lost to a balance race costs ≈ 0.0015 XLM more. The confirmation timeout
  costs one dispute. The parties pay nothing for these (they sign nothing); the seller bears the USDC fees (§3).
- For comparison, the seller's own deposit cost 0.0368 XLM (deploy) + 0.0254 XLM (fund) on E1.
- Today's testnet balances: platform wallet ≈ 9 999.99 XLM, resolver ≈ 9 999.99 XLM: millions of settlements. The
  resolver needs no USDC trustline (it never receives the asset); the platform wallet has one (it receives the fee).
- **Keys missing:** the escrow settings go all together (`server-env-schema.ts`): without both keys there is no escrow,
  so no order can reach custody, and a cancellation in `CREATED` needs no key. Only a deployment that removes the keys
  after orders reached custody can meet a settlement without a key.
- **No XLM:** each platform send is refused and the row stays `SUBMITTED` until the network ends it, then the step is
  tried again. The order stays locked and shows "Returning funds" until someone funds the wallet.

## 7. Scheduler budget and how late a limit acts

Today (`scheduler.ts`, `specs/010-webhooks/contracts/webhooks-api.md`): tick every minute, 25 s, 30 Trustless Work
calls, no order starts with fewer than 5 left, closed share 1, then open orders in rotation.

Trustless Work calls of each F-06 step (counted at the fetch; hash lookups use Stellar RPC and Horizon, not the key):

| Step | Calls |
| --- | --- |
| Deposit timeout, no escrow | 0 (database only) |
| Deposit timeout with an escrow: balance | 1 (+ `recheckDeposit` when a fund landed: up to 4) |
| Payment or confirmation timeout: chain check (milestone status, released, disputed) | 1 |
| Dispute: build + send | 2 |
| Resolve: balance + chain read + build + send | 4 |
| Move after the resolve: chain read (resolved) | 1 |

So one visit of an order costs at most 5 calls, like the start threshold. A cancellation with custody takes three
visits in three ticks: dispute sent; dispute found by hash (transactions step, no key) and resolve sent; resolve found
and the move applied. A confirmation timeout takes two.

Late returns on closed orders (#71, extended to `CANCELLED` by `OD-B26`), one step per hourly visit:

| Closed-order step | Calls |
| --- | --- |
| Reconciliation of a closed order (events, deposits, balance) | 3 |
| Return on a resolved or released escrow: balance + chain read + build + send (`EXCESS_CALLS`) | 4 |
| Return on a `CANCELLED` escrow never disputed, first visit: balance + chain read + dispute build + send | 4 |
| Same, next visit: balance + chain read + resolve build + send | 4 |

So one closed visit costs at most 3 + 4 = **7** calls.

**Settled (technical), revised 2027-01-01.** The run order becomes: transactions (no key) → **limits** → **closed share**
→ events → open orders → more closed orders. Only the first two are new in place:

- `limits`: its own share of at most `LIMITS_CALLS` = **15** calls, its own rotation by order id, one step per order per
  visit, a visit starts only with at least 5 calls left in the share and in the run. Deposit timeouts without an escrow
  cost 0 calls and take up to the batch (25).
- The closed share (`CLOSED_SHARE` = 1 order) moves from the start of the orders step to right after `limits`, so the
  events step can no longer spend it first. Nothing else in the orders step changes.
- Every start already checks its maximum against what is left (`MIN_CALLS_TO_START` = 5 for a visit or an event,
  `EXCESS_CALLS` = 4 for a return), so no run passes 30.

**Arithmetic of one run of 30 calls, worst case** (every visit at its maximum, everything due at once):

| Step | Starts while left ≥ | Used | Left |
| --- | --- | --- | --- |
| Transactions (Stellar RPC, Horizon) | — | 0 | 30 |
| Limits, visit 1 (deposit timeout with a fund: balance 1 + `recheckDeposit` 4) | 5 in share and run | 5 | 25 |
| Limits, visit 2 | 5 | 5 | 20 |
| Limits, visit 3 (share reaches 15) | 5 | 5 | 15 |
| Closed share: reconciliation of one `CANCELLED` order | 5 | 3 | 12 |
| Its late return (withdraw, or dispute, or resolve) | 4 | 4 | 8 |
| Events or open orders: one more reconciliation | 5 | 5 | 3 |
| Nothing else starts (3 < 5) | — | 0 | 3 |
| **Total** | | **27 ≤ 30** | |

With real costs the limits share holds more visits: decide a payment timeout (chain check 1 + dispute build and send 2)
= 3, resolve = 4, move after the resolve = 1. The share runs 3 + 4 + 1 + 3 = 11, then 4 left < 5 stops: 4 visits.

**Bound.** With a tick every minute, Trustless Work answering, and at most 3 orders with an escrow due in the same
minute, a limit is **decided** (intent set and dispute sent, or the confirmation dispute sent) at the first tick after its
deadline. Then: tick +1 the transactions step confirms the dispute by hash (no key) and `limits` sends the resolve;
tick +2 confirms the resolve; tick +3 reads the escrow resolved and moves the order to `CANCELLED`. A confirmation timeout
reaches `IN_DISPUTE` at tick +2. One tick of slack covers a hash not yet readable (`SETTLE_MS` 30 s). So a deposit or
payment timeout is `CANCELLED` by the **5th tick** after its deadline (about 5 minutes), a confirmation timeout
`IN_DISPUTE` by the 4th. Each further 3 orders due in the
same minute add at most one tick, because the share guarantees 3 visits per run. The closed share and its late return
(7 calls) and one more reconciliation (5) always fit next to it, as the table shows, so neither #71's watch nor the late
returns on `CANCELLED` orders can delay a limit, and the limits can never starve them. A 429 pauses every key step, as
today. Meanwhile no one can act late: every action is refused from the deadline on, whatever the tick does (`OD-T05`,
`OD-B25`, `checkTransition`).

## 8. Races and known obligations (settled here unless marked)

1. **Confirm before a timeout acts.** Deposit timeout: first `confirmEscrowTransaction` on any `SUBMITTED` `FUND`; a
   deposit sent before the deadline moves the order by its send time. Payment and confirmation timeouts: first
   `confirmOpenSteps`. If a step is still `SUBMITTED`, or `CONFIRMED` without its move, the timeout waits for the next
   tick (`escrow-integration.md` §6). Then a **chain check**, because a step sent from a wallet outside the app is not in
   the database yet: the payment timeout waits while the escrow's milestone reads `payment_marked` and that notice has
   not been judged by reconciliation (adopted, or refused with its alert); the confirmation timeout does nothing if the
   escrow reads `released`, and skips its own dispute if it reads `isDisputed` (a party's dispute is then adopted by
   reconciliation, `PARTY_DISPUTE`). The exact limit belongs to the timeout: `checkTransition` treats `at ≥ deadline` as
   late, and a step counts by its send time (write-ahead `submittedAt`, or the ledger close time of a wallet step).
2. **A party's dispute in `IN_CUSTODY` after the payment deadline.** `PARTY_DISPUTE` has no time rule in the code, so in
   the minute between the deadline and the tick a party can still open a dispute, and the seller's USDC stays frozen until
   the arbiter decides. BR-09 says the order "is cancelled"; BR-13 says a party may dispute from `IN_CUSTODY`. **Decided 2027-01-01
   (`OD-B25` = A):** from the deadline on, `PARTY_DISPUTE` in `IN_CUSTODY` is refused (a new time rule in
   `checkTransition`), a wallet dispute after it is alerted without a hold, and the payment timeout returns the USDC. A
   dispute whose send time is before the deadline still wins.
3. **A party disputes while a cancellation settles.** The settlement intent is accepted first; a dispute from a wallet
   that lands **after** it is refused by the lock (`SETTLEMENT_PENDING`), alerted without a hold (`OD-B19`), and the
   settlement skips its own dispute and resolves to the seller (measured in E2). A party dispute that landed **before** the
   intent was accepted, not yet seen by the platform, wins in ledger order (F-05 FR-036): the intent is dropped, the
   order goes `IN_DISPUTE` with that party as opener, no funds move, and the arbiter decides. The settlement checks this on
   the chain before its own dispute: `isDisputed` with a dispute that is not ours → reconcile first, then decide.
4. **Hold.** No timeout starts on a held order (`OD-B20`). A settlement already started pauses at its next step, because
   `storeBuilt`, `claimAndSend` and `moveOrder` refuse a held order. A transaction already `SUBMITTED` is still found by
   hash; its move waits for the lift. After the lift the settlement goes on where it stopped, and an expired deadline acts
   at the next tick (`OD-B20`: "the normal rules and time limits apply again"). The escrow may stay disputed while held.
5. **Deposits that arrive during or after a cancellation.** During: the settlement resolves the balance it reads, and a
   race costs one failed resolve (§5). After `CANCELLED`: an escrow already resolved can be emptied with
   `withdraw-remaining-funds` (measured); one never disputed (a cancellation in `CREATED` at balance 0) needs a dispute and
   a resolve again. **Decided 2027-01-01 (`OD-B26` = A):** the same rule as a completed order: 0.01 minimum, 7 days after
   `closedAt`, in the hourly closed visit (§7); smaller or later needs an operator. A partial deposit below 0.01 at
   cancellation is not returned: the order moves to `CANCELLED` and the balance stays for an operator.
6. **Cancel against deposit (`CREATED`).** A `SUBMITTED` `DEPLOY` or `FUND` refuses the cancellation (`409
   TRANSACTION_IN_FLIGHT`, #75). A `BUILT` one (the seller is signing) does not: the intent is accepted, the seller's send
   through the app is refused by the lock, and the settlement waits until every live `DEPLOY`/`FUND` build has expired
   (about 300 s) before it reads the balance, because the seller could still send that XDR from a wallet. Then balance 0
   → `CANCELLED`; balance > 0 → dispute and resolve. The deposit timeout waits the same way.
7. **Notice against cancel, notice against payment timeout, release against confirmation timeout.** The buyer's cancel
   is refused while their notice is `SUBMITTED` or `CONFIRMED` without its move. A notice sent before the deadline counts
   (F-05 FR-031). A notice that lands after an accepted cancellation is refused by the lock and alerted without a hold.
   A release that lands before the platform's dispute ends the order `COMPLETED`; after it, the contract refuses it
   (measured E5).
8. **Crash after any step.** Every step is a row: intent (order), `BUILT`, `SUBMITTED`, `CONFIRMED`, move. The limits step
   re-derives the next step from the rows and the chain on every visit. A `BUILT` platform row is sent again only while
   alive; a `SUBMITTED` one is ended only by the network.
9. **Checks on every user action.** Already true: every action checks its deadline (`checkTransition`), so a late tick
   never lets a late action through (`OD-T05`). A refused action does not run the timeout inline: the limits step does,
   within the bound of §7. The page shows the end of the time at once.

## 9. G-15: repeated cancellations cost the seller fees (decided: `OD-B24` = B)

Each cancellation with custody, and each payment timeout, costs the seller 0.3 % + the platform fee of the amount
(§3; 1.3 % today) plus ≈ 0.062 XLM for deploy and fund. A buyer can accept, wait for the deposit and cancel (or not pay),
over and over, at no cost to themselves. Sybil wallets are free (a Cavos sign-in), so no per-identity rule stops a
determined attacker; it stops the casual one.

| Option | Cost in code | Effect |
| --- | --- | --- |
| A. Disclosure only (today: fees shown before deposit) | None | Nothing limits repeats |
| B. **Cooldown for the buyer**: 3 custody cancellations by the buyer (their cancellation or a payment timeout) in 24 h → that user cannot take the buyer role in a new order for 24 h | Small: one count on the history at order creation, one refusal code, one line on the screen. No migration | Caps the damage per identity; a new wallet escapes it |
| C. The platform refunds its own fee to the seller on a cancellation (a payment from the platform wallet) | Medium: a new payment path, money rows, `BR-02` amendment | The seller loses only 0.3 %; the platform pays for abuse |
| D. The seller sees how often this buyer cancelled before depositing, and may still cancel free in `CREATED` | Small to medium: one query, one line in the deposit area | Informed seller; close to a reputation score, which `OD-B11` puts out of v1 |

Recommendation: **B**, with the numbers above. Cheap, no migration, no reputation system, and it is reversible.
**Decided 2027-01-01: B.** Counted: an order the user joined as buyer, that reached `IN_CUSTODY`, and moved to
`CANCELLED` with reason `BUYER_CANCELLATION` or `PAYMENT_TIMEOUT`. The time of each is its `settlementIntentAt` (when the
cancellation was accepted or the timeout decided). When 3 of them fall within 24 hours, the pause runs until the third's
time + 24 h. It is checked at order creation only, from the rows (no migration).

## 10. Contradictions found

1. `PARTY_DISPUTE` has no time rule, while BR-09 says an order with no notice at the deadline **is** cancelled (§8.2). Resolved by `OD-B25`; `BR-09` and `BR-13` amended (business-context v1.5.0).
2. BR-02's late-deposit rule speaks only of completed orders; cancelled orders have no rule (§8.5). Resolved by `OD-B26`; `BR-02` amended (v1.5.0).
3. Issue #75 says "refuse while a deposit is in flight"; the code's "in flight" is `SUBMITTED`. A `BUILT` fund in the
   seller's hands can still land; handled by waiting its expiry (§8.6).
4. Issue #78 "check deadlines on every user action": `OD-T05` means refusing late actions (already true), not running
   the timeout inline (§8.9).
5. `applyStepEffect` refuses every `PLATFORM` signer (`partyOf`) and maps `DISPUTE` only to `PARTY_DISPUTE`: the
   platform's dispute needs its own effect (none for a cancellation; `CONFIRMATION_TIMEOUT` for the confirmation timeout).
6. Trustless Work answers four codes missing from `platforms/trustless-work.md` §10: `ESCROW_NOT_IN_DISPUTE`,
   `ESCROW_ALREADY_RESOLVED`, `ESCROW_OPENED_FOR_DISPUTE_RESOLUTION`, and `ESCROW_AMOUNTS_TO_TRANSFER_SHOULD_BE_POSITIVE`.
   Added to `trustless-work.md` §10 on 2027-01-01.
7. The read-model showed a wrong balance (0.01974 after the withdraw that emptied E1) and kept `disputed` after the
   resolve. Nothing may decide on it (already the rule, `OD-T11`).
