# Feature Specification: Evidence and file storage (F-14)

**Feature Branch**: `009-evidence`

**Created**: 2026-12-24

**Status**: Draft

**Input**: Epic #61 "[Epic F-14] Evidence and file storage" and its sub-issues #62–#66: store receipts, images and PDFs
privately and verifiably, readable only by the parties and the arbiter, with a hash that proves the file has not changed.

## Clarifications

### Session 2026-12-24

`OD-B07`, `OD-B14`, `OD-T18` and `OD-T21` are resolved. These gaps had a reasonable default, taken without asking the owner.
They are open to correction in review:

- Q: How big is "4 MB"? → A: 4 × 1024 × 1024 bytes per file. A request a little larger than one file plus its form is refused before the rest arrives.
- Q: Does the limit of 5 count bank references and notes? → A: No. It counts files, as `engineering/evidence.md` §3 says. Texts have their length limits only (see Out of Scope and the owner question in the plan).
- Q: What does "mismatched content" refuse? → A: A file whose content is not one of the four types, or whose name extension or declared type names a different type than its content. A file without extension or declared type is judged by its content.
- Q: What is a "cut-off" file? → A: One whose end is missing, judged by the end marker each type has (table in Requirements). Damage in the middle is not detected, and this is said in the upload help.
- Q: What about bytes after the end of a JPEG? → A: Accepted. Phone cameras append trailers and motion photos append a video after the end-of-image marker. A JPEG is complete when its image data reaches that marker; the marker inside the embedded thumbnail does not count (review correction, 2026-12-24).
- Q: Until when does the arbiter see evidence? → A: While the order is in dispute and after the decision, the same rule that lets the arbiter read the order (F-03 FR-020). Receipts included: they matter to the dispute.
- Q: Can the arbiter add evidence? → A: No. Only the buyer and the seller submit (B-8, S-7, B-5). The arbiter only reviews (A-1).
- Q: Is reading the list an access by the arbiter? → A: Yes. The list shows references and notes, so each list and each file the arbiter opens is recorded.
- Q: What if the access cannot be recorded? → A: The arbiter does not get the evidence that time.
- Q: Can a receipt be added in `IN_CUSTODY` without marking the order paid? → A: The service accepts it (#64). No screen offers it in F-14: F-05 puts the same uploader inside *I have paid* (`OD-B14`, `OD-T14`).
- Q: Where do the components appear in F-14? → A: The order page gets an *Evidence* area for its parties and the arbiter, with the list. The uploader appears in it only when the server says this person may add dispute evidence now. No demo page ships.
- Q: The same request sent twice? → A: Two records. Each counts toward the limit, and the list shows both. Evidence cannot be deleted, so the help says to check before sending.
- Q: The file name? → A: Kept, cleaned, only to show and download it. It never names the stored object, never goes in logs or the audit log.
- Q: What if the storage service does not answer? → A: Sending a file is refused with "try again later" and nothing is recorded; references, notes and the list keep working; opening a file shows an error.
- Q: How long is evidence kept? → A: Forever, like the rest of the order record (`OD-T21`). A legal erasure process is not part of F-14 (noted for the owner).
- Q: What if the save fails and nobody knows whether it was recorded (connection lost while committing)? → A: The record is looked up. The stored file is removed only when the record certainly does not exist; if it exists it stays, because evidence is never deleted; if the lookup fails, the file stays and the server log names it for the operator (review correction, 2026-12-24).

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Submit dispute evidence (Priority: P1)

In a dispute, the buyer or the seller adds receipts, images, PDFs, bank references and notes for the arbiter.

**Why this priority**: the arbiter decides on evidence (BR-15); without it a dispute cannot be argued.

**Independent Test**: with an order in dispute, each party adds one of each kind; a third person, the arbiter and a party
outside the allowed states are refused.

**Acceptance Scenarios**:

1. **Given** an order in dispute not yet decided, **When** a party chooses, drops or photographs a file, **Then** they see a preview, its name and size, and can remove it before sending.
2. **Given** a chosen file, **When** they send it, **Then** they see progress, and the new item appears in the list with its author, time and type.
3. **Given** the form, **Then** it says the limits (types, 4 MB, 5 files; under a text field, how many bank references or notes are left of 5), to hide data that is not needed, and that evidence cannot be deleted.
4. **Given** a bank reference up to 120 characters or a note up to 1000, **When** they send it, **Then** it appears in the list.
5. **Given** a file of another type, too big, empty, cut off, a sixth file, or a sixth bank reference or note in the order, **Then** a plain message says why and nothing is stored; a kind with none left is not offered, and the form says why.
6. **Given** the dispute was decided or the order left the dispute, **Then** nothing more can be added.

---

### User Story 2 - Review evidence safely (Priority: P1)

The parties and the arbiter see what was submitted and open each file without risk.

**Why this priority**: evidence nobody can open safely is worthless, and evidence a stranger can open is a leak.

**Independent Test**: open each kind as buyer, seller, arbiter and a third person; compare the hash of each download with the
recorded one.

**Acceptance Scenarios**:

1. **Given** evidence on an order, **When** a party or the arbiter opens the *Evidence* area, **Then** they see each item with author role, time, context, kind and, for files, name, type, size and hash.
2. **Given** an image, **When** they open it, **Then** it shows in a viewer that closes with the keyboard.
3. **Given** a PDF, **When** they open it, **Then** it downloads; it never runs in the page.
4. **Given** a downloaded file, **Then** its SHA-256 equals the one shown.
5. **Given** a third person, **Then** the order and its evidence do not exist for them.
6. **Given** the arbiter opens the list or a file, **Then** the access is recorded with who and when.

---

### User Story 3 - Attach a receipt when paying (Priority: P2)

The buyer can attach a receipt or bank reference while the order is in custody, to help the seller find the payment.

**Why this priority**: optional help (`OD-B14`); F-05 offers it inside *I have paid*.

**Independent Test**: through the service, the buyer adds a receipt in custody; the seller, other states and a sixth file are
refused; the order state does not change.

**Acceptance Scenarios**:

1. **Given** an order in custody, **When** the buyer adds a receipt, **Then** it is recorded and the order state stays the same.
2. **Given** the seller, or any other state, **Then** a receipt is refused.
3. **Given** a receipt, **Then** nothing says or implies it proves the payment (BR-05).

### Edge Cases

- The order leaves the allowed state while the file is uploading: refused, and nothing stays stored.
- Two uploads that would pass the limit arrive together: only up to 5 files are kept.
- Two texts of the same kind that would pass the limit arrive together: only up to 5 are kept (`OD-B18`).
- A person already has more than 5 texts of a kind (stored before the limit): they all stay; nothing more of that kind is accepted.
- Saving the record fails after the file is stored: no record and no file; if removing the file also fails, the server log names the object for the operator, and nobody can reach that file.
- The connection is lost while the record is being saved: if the record exists, its file stays; if it cannot be checked, the file stays and the server log names it.
- The size the browser announces is false or missing: the limit still holds, counted on what arrives.
- The upload is interrupted: nothing is stored.
- An executable renamed `.jpg`, HTML named `.png`, an SVG, a PNG named `.pdf`: refused.
- A phone JPEG with a trailer or a motion-photo video after its end marker: accepted.
- A JPEG cut after its embedded thumbnail (which has its own end marker): refused as cut off.
- A name with folders, control or direction-changing characters, or 300 characters: cleaned and shortened, extension kept.
- A text of only spaces: refused.
- The stored file is missing when someone opens it: an error, never another file.
- The arbiter or a platform wallet tries to submit: refused.
- The storage service is down: files are refused with a retry message; texts and the list still work.

## Requirements *(mandatory)*

### Storage (#62)

- **FR-001**: Files MUST be stored in a private S3-compatible service configured by the operator, reachable only from server code (#62, `OD-T18`, evidence §7).
- **FR-002**: The name of a stored object MUST be random and contain no user data, file name or order data (#62, evidence §4).
- **FR-003**: Storage MUST work with the local service of the development setup and with a real provider, and the docs MUST say the bucket blocks public access (#62, evidence §7).

### Validation (#63)

- **FR-004**: Only JPEG, PNG, WebP and PDF MUST be accepted, identified by their content, never by name or declared type (#63, evidence §3).
- **FR-005**: SVG, HTML, any other content, and a file whose name extension or declared type names another type than its content MUST be refused (#63).
- **FR-006**: Empty files and cut-off files MUST be refused. "Cut-off" means the end marker of the type is missing:

  | Type | Complete when |
  | --- | --- |
  | JPEG | Its segments lead to the image data, and an end-of-image marker follows that data; bytes after it are accepted |
  | PNG | The file ends with the image-end chunk |
  | WebP | The length declared in its header equals the length received |
  | PDF | The end-of-file marker is in its last 1024 bytes |

  Damage inside the file is not detected (#63).
- **FR-007**: A file larger than 4 MB MUST be refused, and the server MUST stop receiving a request once it passes the limit, whatever size it announced (#63).
- **FR-008**: A person MUST NOT have more than 5 files per order and context, also when uploads arrive at the same time (#63, evidence §3).
- **FR-008a**: A person MUST NOT add more than 5 bank references and 5 notes per order, whatever the context, also when requests arrive at the same time; the refusal has its own code; rows already stored are never deleted (`OD-B18`, evidence §3).
- **FR-009**: The file name MUST be cleaned (no folders, control or direction characters, at most 120 characters, extension kept) and the SHA-256 of the exact bytes received MUST be recorded (#63, #61).

### Submitting and listing (#64)

- **FR-010**: A payment receipt (file or bank reference) MUST only be accepted from the buyer while the order is `IN_CUSTODY` (#64, B-5, `OD-B14`).
- **FR-011**: Dispute evidence (file, bank reference or note) MUST only be accepted from the buyer or the seller while the order is `IN_DISPUTE` and its dispute is not decided (#64, B-8, S-7, BR-15, `OD-B07`).
- **FR-012**: A bank reference MUST have 1–120 characters and a note 1–1000, not counting surrounding spaces; both MUST be stored encrypted (#64, evidence §3, data-model §4).
- **FR-013**: The role, the state and the count MUST be checked again at the moment of recording, and the record MUST be written with its audit entry, together or not at all (#64, `OD-T21`).
- **FR-014**: A failed save MUST leave neither a record nor a stored file, and MUST never remove the file of a record that exists. After a failure while saving, the record is looked up: the file is removed only when the record certainly does not exist; if it exists the file stays; if the lookup or the removal fails, the file stays and an error naming it MUST be written to the server log for the operator. A file without a record MUST stay unreachable (#64, `OD-T21`).
- **FR-015**: If the storage service fails, a file MUST be refused with a message to try again, and nothing MUST be recorded (#64).
- **FR-016**: Nobody, the app included, MUST be able to edit or delete evidence; there is no way to ask for it (#64, evidence §6, `OD-T21`).
- **FR-017**: The list MUST give, for each item, author role, time, context and kind, the text for references and notes, and name, type, size and SHA-256 for files, oldest first (#64, #66).
- **FR-018**: Submitting evidence MUST NOT change the order or its escrow; a receipt is never proof of payment (BR-05).

### Access (#65)

- **FR-019**: Only the buyer, the seller and, once the order is or was in dispute, the arbiter MUST read the list or a file. Anyone else MUST get the same answer as for an order that does not exist (#61, #65, evidence §2).
- **FR-020**: Each file request MUST check permission again, serve the recorded type, forbid type guessing, run in a sandbox, never be cached, show images inline and download PDFs (#65, evidence §5).
- **FR-021**: No answer MUST contain where a file is stored or a public or shareable link (#65).
- **FR-022**: Each list or file the arbiter opens MUST be recorded in the audit log; if it cannot be recorded, the arbiter MUST NOT get it (#65).

### Components (#66)

- **FR-023**: The uploader MUST let a person choose a file, drop it, or take a photo on a phone; show a preview, size and progress; and remove a file before sending (#66).
- **FR-024**: Limits and errors MUST be shown in plain words, checked in the browser before sending when possible and always on the server (#66).
- **FR-025**: The uploader MUST warn to hide data that is not needed and that evidence cannot be deleted (#66, evidence §6).
- **FR-026**: The list MUST show author, time and type; images MUST open in a viewer and PDFs MUST download (#66).
- **FR-027**: The same uploader and list MUST serve payment receipts and disputes, given the context (#66).
- **FR-028**: In F-14 the order page MUST show the *Evidence* area to its parties and the arbiter, with the uploader only when the server says this person may add dispute evidence now (#66, app-flow §5).
- **FR-029**: Every screen part MUST work by keyboard and screen reader, from 360 px, in light and dark, with loading, empty and error states (#66, style guide).

### Key Entities

- **Evidence**: one submitted item: order, dispute (if any), author, context (`PAYMENT_RECEIPT`, `DISPUTE`), kind (`FILE`,
  `BANK_REFERENCE`, `NOTE`), encrypted text or stored object, name, type, size, SHA-256, time. Exists since F-09, append-only.
- **Stored object**: the bytes of one file in the private bucket, under a random name.
- **Audit entry**: who submitted, and every access by the arbiter. Exists since F-09.

## Success Criteria *(mandatory)*

- **SC-001**: A third person gets the answer of a missing order on every evidence address, for every state.
- **SC-002**: For each type, the SHA-256 of the downloaded file equals the recorded one.
- **SC-003**: The cases of #63 (renamed executable, HTML named `.png`, oversized, empty, cut-off of each type) are refused in tests.
- **SC-004**: Ten simultaneous uploads by one person to one order and context leave exactly five files.
- **SC-004a**: Ten simultaneous notes by one person to one order leave exactly five (`OD-B18`).
- **SC-005**: A forced failure after storing leaves no record and no file; with the removal also failing, the server log names the object.
- **SC-006**: A person can add and review evidence with the keyboard only, without automatic accessibility errors, light and dark, at 1280 and 390 px.

## Assumptions

- Nothing real reaches `IN_DISPUTE` before F-07, and receipts belong to *I have paid* in F-05. Tests and the local walk-through
  create orders in those states as test data.
- F-07 creates the dispute record when an order enters dispute and records the decision; F-14 reads both.
- The arbiter is the one wallet of `OD-B06`.

## Out of Scope

Reading receipts automatically, antivirus, video, public links (#61). Re-encoding or cleaning images. A count limit for bank
references and notes. The *I have paid* flow and the on-chain `evidence:<id>` reference (F-05). Opening disputes, the arbiter
console and the decision (F-07). Sweeping the bucket for objects without a record.
