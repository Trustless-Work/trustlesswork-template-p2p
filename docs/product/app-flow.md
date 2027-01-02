# App Flow

What the user sees, screen by screen. Rules come from
[`business-context.md`](business-context.md); actions (`B-*`, `S-*`, `A-*`) from
[`domain-model.md`](domain-model.md); visual rules from [`ui-style-guide.md`](../design/ui-style-guide.md).

## 1. Journey

```mermaid
flowchart LR
  L["Landing /"] --> A["/login · /signup"]
  A --> O["/onboarding"]
  O --> M["/market"]
  M -->|accept an offer| D["/orders/:id"]
  M -->|publish an offer| N["/offers/new"]
  N -->|someone accepts| D
  D --> H["/dashboard"]
```

After sign-in the user lands on **`/market`**, or on `/onboarding` when the wallet is not
ready.

## 2. Routes

| Route | Access | Purpose | Feature |
| --- | --- | --- | --- |
| `/` | Public | Landing and Get Started | F-08 |
| `/login`, `/signup` | Public | Cavos sign-in | F-01 |
| `/onboarding` | Session | Prepare the wallet | F-01 |
| `/market` | Session | Browse offers: **Buy** and **Sell** tabs | F-02 |
| `/offers/new`, `/offers` | Session | Publish; my offers | F-02 |
| `/orders`, `/orders/[id]` | Session, party of the order | My orders; the order room | F-03 – F-07 |
| `/dashboard` | Session | Summary of my activity | F-10 |
| `/profile` | Session | Name, wallet, payment accounts | F-11 |
| `/arbiter`, `/arbiter/[orderId]` | Arbiter | Dispute queue and decision | F-07 |

App navigation: Market · My offers · Orders · Dashboard · Profile (plus Disputes for the arbiter).

## 3. Landing (`/`)

A Get Started page for developers, short enough to read in a minute:

1. **Hero:** what it is in one sentence. Actions: *Launch app* and *View on GitHub*.
2. **Why P2P with escrow:** three short points (no counterparty risk, direct payment, neutral
   disputes).
3. **How it works:** publish → deposit → pay → release.
4. **Powered by Trustless Work:** the main section. What the escrow does here, with links to
   the site, docs, Backoffice and escrow viewer.
5. **Wallets by Cavos:** a smaller credit with links to the site and docs.
6. **Get started:** the commands to run it, the same as in the README, and links to the README, setup guide,
   documentation and repository.
7. **Notice:** testnet only, not audited, no real money.

It is a static page: no wallet provider and no session. Every link lives in one file
(`src/features/landing/links.ts`) so forks can change them. It says what is not built yet: the feature
that builds it updates that text (`content.ts` and `views/landing-view.tsx`).

## 4. Market and offers

- **Buy tab** lists sell offers; **Sell tab** lists buy offers. The tab names say what *the
  user* wants to do.
- Filters: fiat currency, payment method, amount in USDC. They stay in the address of the page. Newest first.
- Each offer shows price, limits, available amount, payment methods and payment window.
- Accepting asks for the amount and shows the frozen conditions, both fees and the estimated
  net before confirming (BR-07, `OD-B12`). When a seller accepts a buy offer, they choose
  where to be paid.
- Publishing a sell offer needs at least one payment account, one per payment method. Publishing moves no funds.

## 5. Order room (`/orders/[id]`)

One screen for the whole deal: status and countdown, **one primary action** for the current
user, conditions, chat, escrow panel and history.

| State | Buyer sees | Seller sees |
| --- | --- | --- |
| `CREATED` | Waiting for deposit · Cancel | **Deposit** (two signatures) · Cancel |
| `IN_CUSTODY` | Payment details · **I have paid** (receipt optional) · Cancel · Open dispute | Waiting for payment · Open dispute |
| `PAYMENT_MARKED` | Waiting for confirmation · Open dispute | **Confirm and release** · Open dispute |
| `IN_DISPUTE` | **Add evidence** | **Add evidence** |
| `COMPLETED` / `CANCELLED` | Result, amounts and transactions | Result, amounts and transactions |

- Every signature shows its progress: preparing → sign in wallet → sending → confirming. The
  state changes only when the server confirms it.
- The **Deposit** area, only in `CREATED`:
  - The seller sees three steps (create the escrow, deposit, verify), why there are two approvals, and in the current
    step its phase: preparing, approve in your wallet, sending, confirming. Its primary button is the next approval.
  - Each step shows only what the server confirmed, with a link to the proof on the network. A reload continues at the
    server's step; a send whose answer is lost is read on the server first and never signed again blindly.
  - What blocks the deposit has its own message and fix: no XLM or no trustline (wallet setup), not enough USDC
    (faucet), a rejection or an expired approval, the buyer's missing trustline, escrow not set up.
  - Before the approvals: deposit only through the page; anything sent on top comes back minus the protocol and
    platform fees on that extra, with the order's percentages (`OD-B17`).
  - The buyer sees the same steps without actions and no payment details: those appear in `IN_CUSTODY`, which shows
    without a reload.
- *Confirm and release* warns that it is irreversible (BR-06) and tells the seller to check
  their own bank account, not the receipt (BR-05).
- *I have paid* and *Confirm and release* survive a reload: while the server's transaction is still being confirmed
  the area shows "Confirming on the network…" with no button, and moves on when the server records the new state
  (verified on testnet in the browser, T038).
- The **Result** area, in `COMPLETED`, shows the server's money rows, never a client estimate: released from escrow,
  the Trustless Work fee and the platform fee with their percentages, what the buyer received and, once the hourly
  return ran (F-05 #71), what was returned to the seller above the order. Until the payout is read on the network
  and adds up, it says the amounts are being recorded, with no figures. Below, one link per transaction of the order
  (escrow created, deposit, payment notice, release, excess returned). A deposit sent outside the page is not listed.
- **Time limits and cancellation (F-06).** Each waiting state shows a countdown from the server's clock and what
  happens at zero; it warns in the last 5 minutes and screen readers hear the warning once and the end once. In the
  last 5 minutes of `IN_CUSTODY` the buyer reads: if you already paid, press *I have paid* now; when time ends the USDC
  returns to the seller and you can no longer open a dispute (`OD-B25`). *Cancel* opens a dialog; the buyer's has an
  unchecked box "I have not sent any money to the seller for this order." and says the fees the seller bears when USDC
  returns; with no deposit in custody it says that anything that reached the escrow returns to the seller, minus fees.
  At zero the step says the time is over and the platform is closing the order; *Cancel* and its open dialog go away.
  While funds return, both see *Returning funds* and no action, and the buyer a warning not to pay. A `CANCELLED` order
  says who or what cancelled it (the buyer, the seller, no deposit in time, not paid in time, the arbiter) with the
  returned amount, both fees and the transactions; an order sent to dispute by time says "In dispute: not confirmed in
  time". Each change shows without a reload. A buyer in the 24-hour pause (`OD-B24`) is told until when, in local time,
  when accepting an offer, and cannot confirm; selling is not paused.
- The **Chat** is for the buyer and the seller, and the arbiter while the order is `IN_DISPUTE` (read only). Text
  only, 1–1 000 characters, at most 10 messages per person in 60 s; shown as plain text, never as HTML. New messages
  arrive every 5 s while the page is visible. Once the order is `COMPLETED` or `CANCELLED` it is read-only and keeps
  its messages.
- The **escrow panel** is fetched from Trustless Work and links to the escrow viewer and the
  Stellar explorer. If Trustless Work does not answer, only the panel shows an error.
- The history lists every transition with actor, time and transaction link.
- The **Evidence** area lists the files and texts of the order, oldest first, with author, time, kind and, for a file,
  its type, size and hash. Images open in a viewer; PDFs download. The buyer, the seller and the arbiter of a disputed
  order see it. It shows the uploader only when the server says this person may add dispute evidence now; the receipt
  uploader belongs to *I have paid* (F-05). Nothing shows as saved before the server answers; after a lost connection
  the list is read again before another try, because evidence cannot be deleted.

## 6. Dashboard (`/dashboard`)

Data the user already owns, all from our database:

- **Needs your action:** orders waiting for this user.
- **Figures:** active orders, completed orders, USDC bought, USDC sold, fees paid.
- **Recent activity:** latest transitions and money movements, with explorer links.

No charts in v1.

## 7. Profile (`/profile`)

Display name · wallet address, XLM and USDC balance, trustline · passkey backup · payment
accounts (add, edit, archive) · sign out.

## 8. Every screen

Works on mobile and desktop, in light and dark themes; has loading (`Skeleton`), empty
(`NoData`) and error states; is usable by keyboard.
