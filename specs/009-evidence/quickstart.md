# Quickstart: Evidence and file storage (F-14)

Needs the local stack (`docker compose up`: app, database, storage), the `.env` check of `.claude/rules/local-checks.md`, two
sessions (A buyer, B seller), the arbiter session, and a third session C. The harness of `plan.md` seeds `e2e-evidence` orders:
one `IN_CUSTODY`, one `IN_DISPUTE` with an open dispute.

1. A and B open the disputed order: the *Evidence* area shows the limits, the warnings and the uploader.
2. A chooses a JPEG taken with a phone camera (with a trailer if available), sees the preview, removes it, chooses it again and sends: progress, then the item with author, time, type and hash.
3. A drops a PNG and a PDF; on a phone (390 px) B uses *Take photo*. B adds a bank reference and a note.
4. Refusals, each with a plain message and nothing stored: an `.exe` renamed `.jpg`, HTML named `.png`, an SVG, a PNG named `.pdf`, 0 bytes, a file cut in half of each type, 5 MB, a sixth file.
5. `curl` with a false `Content-Length` and a chunked 6 MB body: 413, and the server stops reading.
6. Open the image (viewer, Escape closes) and the PDF (downloads). `shasum -a 256` of each download equals the hash shown.
7. `curl -I` the file address: the six headers of the contract, `sandbox` included.
8. The arbiter opens the list and a file: two `AuditLog` rows `evidence.list` and `evidence.read`.
9. C opens the order, the list and the file address: 404 for all.
10. On the custody order, A sends a receipt through `curl` (`?context=PAYMENT_RECEIPT`): 201, the order state does not change; B gets 403.
11. Stop the storage container and send a file: 503, no row; texts still work.
12. `pnpm test:db`: ten simultaneous uploads leave five files; a failing save leaves no row and no object; a failing delete logs `evidence.orphan_object`; a lost commit answer keeps the recorded file.
13. In the bucket, every object has a row (`harness/orphans.ts`, read-only).
14. Keyboard only and a screen reader through steps 1–6; axe in the browser, light and dark, 1280 and 390 px.
