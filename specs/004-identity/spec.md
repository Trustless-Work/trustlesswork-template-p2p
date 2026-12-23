# Feature Specification: Identity and wallet with Cavos (F-01)

**Feature Branch**: `004-identity`

**Created**: 2026-12-23

**Status**: Implemented. Not tried by hand, accepted by the owner: Safari, Firefox and email sign-in to the end

**Input**: Epic #20 "[Epic F-01] Identity and wallet with Cavos" and its sub-issues #21–#27: "A new user goes from
`/signup` to `/market` with a funded testnet wallet and a USDC trustline. Every private route and API rejects requests
without a valid session."

## Clarifications

### Session 2026-12-23

`OD-T01`, `OD-T12` and `OD-T16` are resolved; `OD-T17` (mainnet fees) is out of scope. These gaps had a reasonable
default, taken without asking the owner. They are open to correction in review:

- Q: Must the app start without a Cavos account? → A: Yes. The landing promises that four commands are enough. Without an App ID the sign-in screens say what is missing and link the guide; the rest works.
- Q: What happens to a signed-in person whose session ended but whose wallet is still connected? → A: They sign in again without typing anything: the wallet proves the address once more.
- Q: And a valid session without a connected wallet in this browser? → A: They can look around. A notice offers to connect it, because nothing can be signed without it.
- Q: When is a wallet "ready"? → A: It exists on-chain, holds at least 5 XLM and has the USDC trustline. Testnet USDC and the backup are recommended, never required: a buyer needs no USDC to start.
- Q: What if the network cannot be read? → A: Unknown is not "not ready". The app stays usable and the wallet page offers a retry.
- Q: What do the pages of later features show? → A: Their place in the navigation and an honest empty state that says they are not built yet.
- Q: Too many open challenges for one address: reject or replace? → A: Replace the oldest. Rejecting would let anyone lock another person out by asking for challenges with their address.
- Q: Where do Terms and Privacy lead? → A: To Cavos's own, because they rule the wallet. A fork adds its own.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Sign in with a wallet (Priority: P1)

A person signs in with Google, GitHub or an email code and gets a wallet and a session, without knowing what a key is.

**Why this priority**: nothing else in the product works without an identity.

**Independent Test**: from a clean browser, sign in with each method and call the "who am I" endpoint.

**Acceptance Scenarios**:

1. **Given** a new person, **When** they finish Google or GitHub, **Then** they return to the page they started on, their wallet connects and a session opens.
2. **Given** an email address, **When** they ask for a code, **Then** they can type it, ask again after 60 seconds, and have three attempts.
3. **Given** someone who already has an account, **When** they use the sign-up page, **Then** they enter the same account, and the page says so.
4. **Given** an unsupported email provider, a wrong or expired code, a cancelled sign-in or an app that is not registered, **When** it happens, **Then** the person reads what to do next.
5. **Given** a reload in the middle of the return, **When** the page opens again, **Then** they can continue or start over.

---

### User Story 2 - Only the owner of an address gets its session (Priority: P1)

The server gives a session only to who controls the address, and every private page and endpoint requires it.

**Why this priority**: all later permissions rest on it.

**Independent Test**: replay, alter and swap a real signature; request each private page and endpoint without a session.

**Acceptance Scenarios**:

1. **Given** a challenge, **When** its signature is used twice, even at the same time, **Then** exactly one session exists.
2. **Given** an expired or altered challenge, another address, another network or a signature without the wallet's prefix, **When** it is verified, **Then** it is rejected.
3. **Given** no session, **When** a private page opens, **Then** the person signs in and returns to that page; never to another site.
4. **Given** a revoked or expired session, **When** an endpoint is called, **Then** it answers 401.
5. **Given** a sign-out, **When** it finishes, **Then** the session and the wallet connection are gone and no "session expired" message appears.
6. **Given** the wallet connected in the browser is not the one of the session, **When** the app notices, **Then** the session ends.

---

### User Story 3 - Prepare the wallet (Priority: P1)

A new person funds the wallet and enables USDC in a guided page, seeing each transaction.

**Why this priority**: escrow transactions are paid by whoever signs them; without this no trade can start.

**Independent Test**: with a new wallet, complete the page, reload between steps, and compare it with the explorer.

**Acceptance Scenarios**:

1. **Given** a new wallet, **When** the page opens, **Then** it shows only what is missing, read from the network.
2. **Given** a step that fails, **When** the person retries, **Then** it continues from there.
3. **Given** a reload, **When** the page opens again, **Then** finished steps stay finished.
4. **Given** a finished step, **When** the person wants proof, **Then** a link opens it in the explorer.
5. **Given** a ready wallet, **When** the page is opened, **Then** it is skipped.
6. **Given** a browser that does not hold the key, **When** the person enters, **Then** a restore screen explains how to get it back.

---

### User Story 4 - Move around the app (Priority: P2)

A signed-in person finds every section, their address, the theme and the way out, on any device.

**Why this priority**: it gives the later features their place; alone it adds little.

**Independent Test**: use the navigation with mouse, keyboard and a 360 px screen, in both themes, as a user and as the arbiter.

**Acceptance Scenarios**:

1. **Given** a signed-in user, **When** any section opens, **Then** they see Market, My offers, Orders, Dashboard and Profile, the current one marked, and a *Testnet* banner.
2. **Given** the arbiter, **When** they sign in, **Then** they also see Disputes. For anyone else it is not shown and its page does not exist (404).
3. **Given** a wallet that is not ready, **When** a section opens, **Then** the person is taken to prepare it, and later to where they were going.

### Edge Cases

- Two tabs sign in at once: each gets its own session; both work.
- The network faucet is down or limited: the step says so and offers a retry.
- The person rejects the wallet's approval window: nothing changes and the step can be retried.
- The person goes back from Google without choosing an account: the buttons work again.
- The wallet service or the network is down: the pages open and say which part failed.
- An old session cookie that is not valid: treated as none.

## Requirements *(mandatory)*

- **FR-001**: Before the design is final, a trial with a real wallet MUST prove: funding, trustline, building and signing an escrow deployment and deposit whose hash stays the same, how long a transaction stays valid, and which actions open the approval window. Results go to the docs (#21).
- **FR-002**: The wallet service MUST load only on sign-in and app pages, on testnet, with keys outside the page, and MUST NOT load on the landing (#22, `OD-T12`).
- **FR-003**: Pages MUST be allowed to contact only the origins they need (#22).
- **FR-004**: The guides MUST warn that the wallet salt never changes (#22, CV-7).
- **FR-005**: `/login` and `/signup` MUST offer Google, GitHub and email code through one flow; only the text differs (#23).
- **FR-006**: They MUST cover loading, error, cancelled and missing configuration, with messages that say what to do (#23).
- **FR-007**: The server MUST issue single-use challenges valid for five minutes, with domain, address, network, nonce, issue and expiry times, and limit the open ones per address (#24).
- **FR-008**: It MUST verify the signature against the stored address and message, use the challenge and create the session in one step, and create the user the first time (#24, `OD-T01`).
- **FR-009**: It MUST NOT use the identifier or email of the wallet service to authorize (#24).
- **FR-010**: The session token MUST be random, unreadable by scripts, valid seven days, and stored only as a hash (#25).
- **FR-011**: Mutating endpoints MUST reject other origins; private ones MUST reject missing, expired and revoked sessions (#25).
- **FR-012**: Return addresses MUST be limited to pages of the app (#25).
- **FR-013**: Sign-out MUST revoke the session and disconnect the wallet, without an expiry message (#25).
- **FR-014**: The arbiter MUST be recognized only by address, on the server (#25, `OD-B06`).
- **FR-015**: `/onboarding` MUST read every step from the network, show only what is missing, and let each step be retried and resumed, with explorer links (#26).
- **FR-016**: It MUST offer testnet USDC and recommend a backup, both optional, and offer to restore a wallet missing from this browser (#26).
- **FR-017**: The app MUST have the navigation of app-flow §2, account menu with address, copy, theme and sign-out, a *Testnet* banner, and an entry for the arbiter only (#27).
- **FR-018**: It MUST work at 360 px and up, with a keyboard, in light and dark (#27).
- **FR-019**: The landing and the README MUST stop saying that sign-in is missing (app-flow §3).

### Key Entities

- **Challenge**: address, exact message, expiry, use. **Session**: user, token hash, expiry, revocation. **User**: address. All exist since F-09.
- **Wallet readiness**: exists, XLM, USDC trustline, USDC balance. Read from the network, never stored.

## Success Criteria *(mandatory)*

- **SC-001**: A new person reaches the market with a ready testnet wallet in under three minutes, with each sign-in method.
- **SC-002**: Every reuse, alteration or swap of a signature in User Story 2 is rejected; two simultaneous uses give one session.
- **SC-003**: Every private page and endpoint rejects a request without a valid session, checked from a list that a new route cannot escape.
- **SC-004**: No blocked-content error appears in the browser during sign-in, preparation and signing.
- **SC-005**: No automatic accessibility error on the new screens, light and dark, desktop and phone.
- **SC-006**: The trial results, with their transaction hashes, are in the docs.

## Out of Scope

Other sign-in providers, external wallets, several wallets per user, KYC, mainnet, display name and payment accounts (F-11).
