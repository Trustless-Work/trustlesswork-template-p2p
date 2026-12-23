# Feature Specification: Project Foundation (F-00)

**Feature Branch**: `001-project-foundation`

**Created**: 2026-12-23

**Status**: Draft

**Input**: User description: "F-00 Foundation (`docs/feature-map.md`): align the codebase into the unified modular source structure, enable automated test verification, enforce fail-fast configuration separation between server secrets and public settings, and establish shared client data-state, input-validation, and canonical P2P vocabulary foundations without changing existing user-facing behavior."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Preserve Existing User-Facing Experience Under Modular Layout (Priority: P1)

Visitors opening the landing page, sign-in page, and sign-up page continue to see the exact same branding, theme-aware logo, colors, typography, and navigation links after the project files are reorganized into the target modular layout (`docs/feature-map.md` F-00, `RD-02`).

**Why this priority**: Existing public and entry screens are the baseline of the template; reorganizing project structure must introduce zero visual or navigation regressions before domain features (`F-01`–`F-07`) build on top of it.

**Independent Test**: Open `/`, `/login`, and `/signup` in both light and dark modes and verify all links, form controls, window icon, and theme-switching logos behave identically to the pre-migration baseline.

**Acceptance Scenarios**:

1. **Given** a visitor opens `/`, `/login`, or `/signup`, **When** the page renders in light or dark theme, **Then** the layout, brand colors, window icon, and theme-appropriate logo match the pre-migration baseline with zero broken links or missing assets.
2. **Given** a visitor is on `/login`, **When** they activate the "Sign up" link (and vice versa from `/signup` to "Sign in"), **Then** navigation completes without errors and preserves full responsiveness across mobile and desktop viewports.
3. **Given** the reorganized project structure, **When** a contributor adds a new feature module, **Then** clear, isolated boundaries exist for routes, domain rules, feature slices, shared UI, shared types, helpers, and providers without legacy root-level source duplicates remaining.

---

### User Story 2 - Automated Behavior Verification & Release Gate Pipeline (Priority: P1)

Maintainers and coding agents can execute an automated verification command—both locally and automatically on every proposed change—that validates behavior checks, code quality rules, type contracts, and production build readiness before any P2P rule is implemented (`Constitution` Gate 3, `OD-T06`).

**Why this priority**: Constitution Principle III ("Verified, Not Assumed") and Principle VII ("Custody Integrity") require executable behavior tests before shipping domain features; without an active test runner and automated pipeline, subsequent features cannot satisfy project quality gates.

**Independent Test**: Run the verification command on a passing check and confirm exit success; introduce a deliberate assertion failure and confirm the command and continuous integration pipeline fail and block completion.

**Acceptance Scenarios**:

1. **Given** a clean checkout of the repository, **When** a contributor runs the automated test command, **Then** co-located verification checks execute and report pass/fail results in under 10 seconds.
2. **Given** a behavior check that fails, **When** the verification suite or continuous integration workflow runs, **Then** execution exits with a non-zero status and reports the exact failing expectation before the production build step succeeds.
3. **Given** any proposed change in version control, **When** continuous integration runs, **Then** code quality checks, type checks, automated tests, and a production build all run automatically in sequence.

---

### User Story 3 - Fail-Fast Configuration & Canonical Domain Vocabulary Baseline (Priority: P2)

Operators deploying or running the application get immediate, actionable validation errors if required configuration values are missing or invalid—with strict separation guaranteeing server-only secrets never reach client browsers—while feature teams have a single canonical definition of P2P order states, roles, and client state/validation wiring ready for `F-01`–`F-07` (`OD-T07`).

**Why this priority**: Misconfigured secrets or duplicated order-state definitions cause security leaks and state-machine drift; establishing validated configuration and canonical shared primitives once prevents divergence across upcoming features.

**Independent Test**: Start or build the app with an invalid configuration value and verify startup fails immediately with a descriptive message; validate that canonical P2P states match `docs/business-context.md` §5 1:1 through automated checks.

**Acceptance Scenarios**:

1. **Given** a missing or malformed required configuration variable, **When** the application builds or starts, **Then** validation fails immediately with a human-readable error naming the invalid variable rather than failing later at runtime.
2. **Given** server-only secret configuration values, **When** client-side code attempts to access configuration, **Then** only explicitly public settings are exposed and server secrets remain inaccessible to browser bundles.
3. **Given** the canonical shared domain primitives, **When** automated checks inspect the allowed order states and actor roles, **Then** the states match `CREATED`, `IN_CUSTODY`, `PAYMENT_MARKED`, `IN_DISPUTE`, `COMPLETED`, and `CANCELLED` from `docs/business-context.md` §5 with no extra or missing states.

---

### Edge Cases

- What happens when an environment has no `.env` file during automated tests or continuous integration? Documented placeholder/test defaults allow automated checks and builds to run deterministically without real secrets.
- What happens if legacy root-level source folders (`app/`, `components/`, `lib/`, `hooks/`) are left behind alongside the unified source directory? Build or import resolution could silently hit stale files; legacy root source directories MUST be removed as part of the move.
- What happens when client state caches or form inputs receive malformed payloads? Shared validation and client-query wiring reject invalid shapes deterministically instead of passing unvalidated data to screens.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The project MUST organize all application source files under a single unified source root (`RD-02`) with dedicated boundaries for routes, pure domain logic, vertical feature slices, shared UI primitives, shared types, helpers, infrastructure utilities, and cross-feature providers, removing duplicate root-level source folders.
- **FR-002**: Existing user-facing routes (`/`, `/login`, `/signup`), branding assets, theme switching, and metadata MUST preserve 100% of their current visual appearance and navigation behavior after reorganization.
- **FR-003**: The project MUST provide a single-run automated test command and an interactive watch command (`OD-T06`) that discover and execute co-located behavior tests across source modules.
- **FR-004**: The project MUST centralize all runtime and build-time configuration access into a single validated registry (`OD-T07`) that strictly separates server-only secrets from browser-visible settings, fails fast on invalid values, and documents every key with safe dummy values in `.env.example`.
- **FR-005**: The project MUST provide application-wide client query management and schema-driven input/response validation capabilities (`OD-T07`) ready for consumption by feature slices without mounting custody/escrow providers on public or auth routes.
- **FR-006**: The project MUST define canonical shared domain primitives for identifiers, timestamps, wallet addresses, actor roles (`buyer`, `seller`, `arbiter`, `platform`), and the closed six-state order lifecycle (`docs/business-context.md` §5), verified by co-located automated tests.
- **FR-007**: The project MUST include an automated continuous integration workflow that executes static lint analysis, type verification, automated tests, and production build verification on pushes and pull requests, failing the pipeline if any step fails.
- **FR-008**: This feature MUST NOT introduce any new end-user P2P trading screens, persistence tables, authentication backends, or escrow operations (deferred to `F-01`–`F-07` per `docs/feature-map.md`).

### Key Entities

- **Configuration Profile**: Validated set of runtime settings partitioned into server-only secrets and public client-safe parameters.
- **Canonical Order Lifecycle Vocabulary**: Closed set of six order states (`CREATED`, `IN_CUSTODY`, `PAYMENT_MARKED`, `IN_DISPUTE`, `COMPLETED`, `CANCELLED`) and four actor roles (`buyer`, `seller`, `arbiter`, `platform`) shared across all upcoming P2P features.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of existing routes (`/`, `/login`, `/signup`) build and render without errors, broken links, or visual changes in both light and dark themes.
- **SC-002**: Automated test execution completes in under 10 seconds on a clean checkout and exits with a non-zero code whenever any expectation fails, activating Constitution Quality Gate 3.
- **SC-003**: 100% of environment configuration reads in application code pass through the centralized configuration registry, with zero direct unvalidated environment lookups outside that registry.
- **SC-004**: Invalid or missing required configuration values are caught 100% of the time at startup/build validation before serving traffic.
- **SC-005**: Continuous integration runs lint, typecheck, automated tests, and production build end-to-end with zero errors and zero warnings on a clean environment using documented placeholder configuration.

## Assumptions

- Per `docs/feature-map.md`, `F-00` owns zero `BR-xx` operational transitions; it establishes the structural, testing, configuration, and vocabulary foundation required before `F-01`–`F-07` implement `BR-01`–`BR-16`.
- Database provisioning and authentication provider wiring are intentionally excluded from `F-00` and remain scoped to `F-01` once `OD-T01` and `OD-T02` are closed.
- `.specify/feature.json` tracks `specs/001-project-foundation` as the active feature; git branch `001-project-foundation` will be cut from `main` once the foundational documentation commit lands.
