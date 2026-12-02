# How passage edits and sync revisions replaced "written once"

Earlier versions of Glossamer used an **insert-once** sync rule: once [Neon](glossary.md#neon) stored a passage, lookup, or [context sentence](glossary.md#context-sentence) under a given ID, only passage titles and `not_found -> found` lookup upgrades could update that row in place. Editing a synced passage's text or language had to tombstone the old ID and create a replacement ID, signed-in imports had to diff server IDs and emit tombstones from the browser, and any same-ID body mismatch (for example after a lost sync acknowledgement or an edited backup file) parked the row with a `conflict` error that blocked sign-out.

Revision-based sync (`drizzle/0010_sync_revisions.sql`) retired that design. This note summarizes what replaced it.

## 1. Per-user monotonic `rev` and delta pull slices

Each user has an `account_sync` row holding `(account_epoch, last_rev)`. Every sync mutation for that user locks `account_sync FOR UPDATE` and assigns contiguous, gap-free [revisions](glossary.md#revision) (`rev`) across `texts`, `lookups`, `contexts`, and `deletions`.

Instead of re-downloading the entire account sorted by ID on every lookup, the browser stores `{ account_epoch, last_pulled_rev }` in IndexedDB (`db.meta`) and calls `GET /api/sync?since=<last_pulled_rev>`. Each [pull slice](glossary.md#pull-slice) returns up to ~500 of the lowest-`rev` changes across all four tables and advances `last_pulled_rev` atomically. When nothing else changed on the server before a push (`canAdvanceCursor: true`), the browser advances `last_pulled_rev` directly to the push cursor without echo-pulling its own writes.

## 2. In-place passage updates with concurrent-edit auto-fork

All local edits to a passage — title, language, or text — now update the existing row in place (`synced_at = ""`), keeping its `id` and `base_rev` (the server `rev` this browser last received or pushed for that row). No replacement IDs or tombstones are created during normal editing.

When `POST /api/sync` receives a passage (`decideTextPush`):

- **New ID (`!stored` and not tombstoned):** Inserted at `nextRev()`.
- **Identical retry (`sameTextFields`):** Accepted idempotently at `stored.rev` without advancing `last_rev`.
- **Normal edit (`baseRev === stored.rev`):** Updated in place (`title`, `language`, `languageLabel`, `content`, `updated_at`, `rev = nextRev()`). Postgres enforces the 20 MB quota trigger (`BEFORE INSERT OR UPDATE`) while excluding the row's own previous size so edits never double-count.
- **Title-only difference (`sameTextBody`, different `title`):** Even if `baseRev !== stored.rev`, `title` updates in place at `nextRev()`. Automatic title disambiguation (`" 2"`, `" 3"`, …) and renames never fork duplicate passages.
- **True concurrent offline edit or lost-ACK race (`baseRev !== stored.rev` and body or language differs, or `baseRev > 0` against a tombstone):** Instead of rejecting the row with `conflict` and blocking sign-out, the server keeps `stored` intact and inserts the incoming edit under a fresh UUID with a disambiguated title (`forked`). Both devices converge on both versions, and if the user currently had the edited passage open, the reader seamlessly switches `activeId` to the forked copy.

## 3. Deterministic context IDs and clean resurrection

Context IDs are computed deterministically (`ctx_<43-char base64url SHA-256>`) from length-framed NFC `(language, lemma, sentence)` in `src/lib/sync/contextId.ts`. Two devices looking up the same word in the same sentence always produce the exact same ID, eliminating `settled.contexts` ID remapping. If a context sentence was deleted (writing a tombstone) and later looked up again (`createdAt >= deletedAt`), both the local store and `POST /api/sync` clear the tombstone and re-insert the context cleanly.

## 4. `account_epoch` for Clear Account Data and signed-in Import

- **`DELETE /api/account/data`** increments `account_epoch` while wiping the user's rows and tombstones.
- **`POST /api/account/import`** validates the export JSON up front, increments `account_epoch`, wipes the old rows and tombstones, and inserts the imported snapshot with fresh contiguous `rev` values in one Postgres transaction.

When any other signed-in browser next syncs and sees `remote.accountEpoch !== local.account_epoch`, it deletes its clean previously synced rows, resets `base_rev = 0` on any offline dirty edits so unpushed work survives, and pulls the new generation cleanly from `since = 0`.
