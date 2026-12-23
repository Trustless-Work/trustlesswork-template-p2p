# Feature Specification: Landing and Get Started (F-08)

**Feature Branch**: `003-landing`

**Created**: 2026-12-23

**Status**: Implemented

**Input**: Epic #16 "[Epic F-08] Landing and Get Started" and its sub-issues #17–#19: "Explain the template in one minute and take developers to the code. Trustless Work is the main subject; Cavos gets credit."

## Clarifications

### Session 2026-12-23

No open `OD-*` affects this feature (`OD-B15` adds the page, `OD-T08` limits it to testnet). These gaps had a
reasonable default, taken without asking the owner. They are open to correction in review:

- Q: How does the page describe trades and escrow, which are not built yet? → A: It explains the trade the template is designed for, and says on the first screen, and again where each provider is credited, what is not built yet. Each later feature updates that text.
- Q: "The three commands" of app-flow §3 are not enough: the app stops without an encryption key, and the database needs its tables. → A: The page shows four steps, the same ones as the README. App-flow is corrected.
- Q: What does "each section fits on one screen" mean? → A: On a 1280 × 800 desktop and on a 390 × 844 phone, no section is taller than the screen.
- Q: "One accent per view" and "one accent per block" both appear in the guide. → A: One accent color, one highlighted word per headline, and one primary button on the whole page.
- Q: Are app pages hidden from search engines by blocking them? → A: No. A blocked page can still be listed, because its "do not index" mark is never read. They stay readable and carry the mark.
- Q: Does an external site that is down block a pull request? → A: No. Internal links are checked with every change; external ones in their own check, weekly and when the links change. A site that refuses robots is reported as not verified, never as correct.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Understand the template in one minute (Priority: P1)

A developer opens the page and learns what the template does, why it uses an escrow, who provides it, and what is and is not ready.

**Why this priority**: it is the reason for the page.

**Independent Test**: read only the page and answer: what is it, how does a trade work, what does Trustless Work do, can I use real money?

**Acceptance Scenarios**:

1. **Given** a new visitor, **When** the page opens, **Then** the first screen says what the template is, what is not built yet, and offers *Launch app* and *View on GitHub*.
2. **Given** the page, **When** it is read in order, **Then** it covers the seven parts of app-flow §3.
3. **Given** any statement about sign-in, trades or escrow, **When** it is compared with the code, **Then** the page does not present as working something that is not.
4. **Given** the page, **When** the visitor looks for its limits, **Then** it says: test network only, not audited, no real money.

---

### User Story 2 - Run it without leaving the page (Priority: P1)

A developer copies the commands and has the app running.

**Why this priority**: it is the action the page exists to cause.

**Independent Test**: on a clean folder, run only what the page shows and open the app.

**Acceptance Scenarios**:

1. **Given** a computer with Git and Docker, **When** the commands are run in order, **Then** the app opens locally.
2. **Given** a command, **When** its copy button is used with mouse or keyboard, **Then** the exact command is in the clipboard and the result is visible and announced.
3. **Given** a browser that refuses the clipboard, **When** the button is used, **Then** the page says that it was not copied.
4. **Given** a fork, **When** its owner changes the links, **Then** one file is enough.

---

### User Story 3 - Share it and use it anywhere (Priority: P2)

Anyone can find the page, share it with a good preview and use it on a phone, with a keyboard or with a screen reader.

**Why this priority**: it improves a page that already works.

**Independent Test**: audit the page on mobile and inspect its preview data.

**Acceptance Scenarios**:

1. **Given** a shared link, **When** a social network reads it, **Then** it finds title, description and image.
2. **Given** a search engine, **When** it reads the site, **Then** it lists the landing and not the app pages.
3. **Given** 360 px, tablet and desktop, in light and dark, **When** the page is shown, **Then** nothing overflows or loses contrast.
4. **Given** a keyboard, **When** the visitor moves through the page, **Then** every control is reachable and its focus visible.

### Edge Cases

- A command longer than a phone: it wraps inside its box and copies without the breaks.
- The logo in a stretched container: it keeps its proportions.
- JavaScript off: all the text, links and commands remain; only copying is lost.
- A linked document is renamed or deleted: the tests fail.

## Requirements *(mandatory)*

- **FR-001**: The page MUST contain the parts of app-flow §3 in order, with headlines of at most nine words (#17).
- **FR-002**: It MUST give three reasons for an escrow: no counterparty risk, direct payment, neutral disputes (#17, BR-01, BR-04, BR-15).
- **FR-003**: It MUST say what Trustless Work does here and link its site, documentation, Backoffice and escrow viewer (#17).
- **FR-004**: It MUST credit Cavos, less prominently, with its site and documentation (#17).
- **FR-005**: It MUST state test network only, not audited, no real money, and name what is not built yet (#17, `OD-T08`).
- **FR-006**: All links MUST live in one typed file (#17).
- **FR-007**: It MUST have one primary action, *Launch app* to `/login`, and *View on GitHub* as secondary (#18).
- **FR-008**: Commands MUST match the README and have a copy button that reports success and failure (#18).
- **FR-009**: The page MUST be generated at build time, without session, wallet provider or data requests (#18).
- **FR-010**: It MUST follow the style guide and be correct at 360 px, tablet and desktop in both themes (#18).
- **FR-011**: It MUST have title, description, preview image, canonical address, sitemap and robots (#19).
- **FR-012**: App pages MUST be marked as not indexable (#19).
- **FR-013**: It MUST be usable by keyboard and screen reader, with headings in order (#19).
- **FR-014**: Internal and external links MUST be checked automatically (#19).

## Success Criteria *(mandatory)*

- **SC-001**: The visible text is under 500 words, about two minutes at most.
- **SC-002**: No section is taller than the screen at 1280 × 800 and 390 × 844.
- **SC-003**: The commands of the page, and nothing else, start the app on a clean copy.
- **SC-004**: Accessibility and SEO score at least 95 on mobile.
- **SC-005**: Every link answers.

## Assumptions

- English only, like the rest of the interface.
- Readers are developers who already use Git and Docker.

## Out of Scope

Sign-in logic, live market data, blog, analytics, a visible theme switch.
