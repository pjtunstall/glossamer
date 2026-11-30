# Correctness progress

Living note of what has landed from `docs/reviews/correctness-plan.md`. The issues list stays as written. `docs/description.md` is the description of the running app.

## Phase 1 — Pin writes to the session that started them

Landed.

Storage helpers take the Dexie handle captured at the start of the action. `getDb()` after an `await` is no longer how a write chooses its database. `src/lib/db/scope.ts` captures `{ db, userId, epoch }`. A signed-in scope is not writable during a flush or a teardown, and it does not follow a later sign-out into `glossamer-guest`. A guest scope stays writable during the sign-in-choice hold.

`src/lib/sync/epoch.ts` is the epoch. `syncGates` allows both apply and push only when the captured epoch is still current and the hold is `open` or `flushing`. Sign-out, cancel, clear, close account, and a real user-id change bump it. `src/lib/sync/queue.ts` is the single account queue for sync, preference posts, remote deletes, the sign-in choice, sign-out, clear, and close account. `"online"` does not start a sync while the sign-in dialog is open or while a teardown is in progress.

Lookups capture `{ db, userId, textId, requestId }`. History is written only when that scope is still writable. The panel updates only when that request is still the latest and that text is still open. Switching texts bumps the request id and clears the panel.

Sign-out flushes on the queue and tries once more if rows appeared during the flush. A failed or aborted flush keeps the session and the local rows. Success wipes the account database, then signs out. Cancel bumps the epoch, wipes the captured account database, and signs out without uploading. Close account calls `deleteUser()` first and wipes the local account database only after that succeeds. `DELETE /api/account/data` deletes texts, lookups, contexts, and preferences in one transaction; a failed response does not wipe the local database. Reloading while the same user is signed in does not jump to the newest text.

`docs/description.md` auth lifecycle, the sync-queue paragraph, the close-account chart, and the cancel/sign-out reviewer note match this.

Left on purpose:

- The sync fetch deadline was left until the sync path stopped changing. It is Phase 8.
- Deletes can still come back. There are no tombstones.
- Preference clobber, and clear data recreating the server preference row, were left here and are done in Phase 2.

Tests: `src/lib/sync/epoch.test.ts` (a bumped epoch closes apply and push; a sign-out flush may upload only on the epoch captured after the hold) and `src/lib/db/scope.test.ts`. The earlier characterisation tests still pass.

Checked in the browser while signed in: switching texts leaves the reader on the text on screen, and a definition opened on one text is gone after the switch. Sign-out, cancel, and clear were not exercised on that account.

## Phase 2 — One preference record, one form draft

Landed.

`pushPreferencesOnly` is gone. A language choice, a highlight toggle, a submitted text, or an import marks the local record dirty and leaves `updatedAt` at the server time last accepted. The next queued sync sends that edit. A clean record is not sent, so a sync of texts does not bump the preference row and a reset does not recreate it.

Pull applies server preferences only when the local record is clean. A download that returns after a local edit cannot write `localStorage` or be pushed back. The server compares the client’s `updatedAt` with `preferences.updated_at` and rejects the push when the server row is newer. A rejected push is applied locally only if the client is still clean; a dirty edit stays for a later attempt. If the user edits again while a push is in flight, that newer edit stays dirty and the base moves forward to the time just written.

The paste form keeps its own draft. Sync updates highlighting, and updates the draft language only while the form is closed. A single search hit highlights that row and does not call `chooseLanguage`. Clear data (guest or account) and a successful close account reset the slot to Any and highlighting on, clean, with no server time. Sign out leaves the slot. Cancel sign-in writes back the snapshot taken when the guest prompt opened.

`docs/description.md` preference slot, sync rules, auth lifecycle, import, the paste and sync charts, and the preference reviewer note match this.

Left on purpose: deletes and title edits were left for Phase 3, and are done there. The sync fetch deadline is Phase 8.

Tests: `src/lib/preferences/reconcile.test.ts`. Dirty local beats a stale server row, a clean local accepts it, and a push that saw an older `updatedAt` is rejected. A clean record produces no push body.

## Phase 3 — Deletes and title edits are part of sync

Landed.

Deleting a text or a history row writes a tombstone and removes the live row in one local transaction, then the queued sync pushes that tombstone. The server deletes the live row, keeps the tombstone, and refuses a later insert of the same id. A pull applies tombstones and does not insert a tombstoned id, so a snapshot from before the delete cannot put the row back. If the download fails, creates, title updates, and tombstones are still uploaded.

A renamed title sets `title_dirty` and does not clear `synced_at`. The push updates `title` only. A pull copies the server title onto a row that is not dirty. Disambiguation orders rows by `created_at` then id, so two devices with the same rows rename the same one.

Signed-in import asks, reads server ids without writing them over the file, replaces the local stores, and tombstones every server id the file did not keep. Guest merge saves a colliding id with a different body under a new id. Import names the rows it skipped and refuses an invalid lookup or context id instead of truncating it.

`docs/description.md` sync rules, the account-sync and import charts, the import section, and the insert-only reviewer note match this.

Left on purpose at the time: context rows were not deleted with the last history row. That is done in Phase 4. The sync fetch deadline is Phase 8. Content of an existing id is still not updated.

Tests: `src/lib/sync/protocol.test.ts`. Create-then-delete stays absent. A pull snapshot does not restore a tombstoned id. A dirty title beats the server title, and two devices rename the same row. Import tombstones the missing server id. A guest text with a different body is kept under a new id.

## Phase 4 — Contexts have one identity, and bad rows step aside

Landed.

IndexedDB now keeps one context per language, lemma, and sentence. Opening an older database drops duplicate sentences first, keeping the oldest `created_at`, and then adds the unique index. A new context is inserted inside a transaction on that index, so two overlapping lookups store one row.

If the server already has that sentence under another id, the push returns the existing id and does not accept the loser. The client deletes its duplicate and keeps the existing id, marked synced.

Deleting a history row tombstones the context when no remaining lookup in that language has that lemma and sentence. Removing a text does not remove history or contexts. The confirmation says so.

A row the server refuses is stored with the refusal code and left out of later batches. Quota and length failures are the only limit errors. Other refusals, including an unknown database error, are named in a note that stays until the row is deleted or Try again clears the code. A batch that accepts nothing continues on to later ids.

`docs/description.md` context store, sync conflict behaviour, the delete paragraph, and the reviewer note match this.

Left on purpose at the time: the sync fetch deadline, lookup chains, cached misses, and the not-found update. Chains, misses, and the not-found update are done in Phase 5. The sync fetch deadline is Phase 8. History and context caps are done in Phase 6.

Tests: `src/lib/sync/contextRules.test.ts`. The oldest id wins a duplicate sentence. The losing id is replaced by the server id. A context is deleted only with the last history row that used it. Five hundred rejected texts do not occupy the next batch, and an unknown database error is not a size limit.

## Phase 5 — The lookup on screen is the lookup that was saved

Landed.

A history row stores the page titles that were opened, in order. Reopen fetches that chain. An older row with no chain still opens the surface and then the stored lemma, matching a direct form-of target by the text language’s case fold. When auto-follow stops at the depth cap and one further target remains, that target stays a link and the stored lemma is the last page opened.

A miss is not kept in the session cache, and `/api/define` sends `Cache-Control: no-store` for an empty result and for a timeout. Try again, a history click, and submitting a word skip that cache. A hit is stored in IndexedDB under the page title and under the headword that was requested. The definition cache is cleared when the signed-in user changes.

Headwords, highlighting, and form-of deduplication fold case with the text language. Any uses the root locale. “Try another form” records, shows, and highlights the submitted word. A failed link leaves the open entries and shows the error on the link.

Clicking a not-found history row fetches again. A hit updates that same row to found, fills the lemma and chain, and, if the server already had the miss, syncs that change only. A repeated miss does not add a row. A click in the text still does.

A definition request aborts after 20 seconds, once. The panel shows the error and Try again, and nothing is written. The server answers 504 with `no-store`. The token-bucket wait is still a wait of up to 5 seconds, then 429.

`docs/description.md` lookup behavior, the lookups store, the Wiktapi proxy, and the not-found reviewer note match this.

Left on purpose: the account-request deadline is Phase 8. History and context caps, and paging the download, are done in Phase 6. Page breaks and the other tab are done in Phase 7.

Tests: `src/lib/lookup/chain.test.ts`, `src/lib/net/fetchWithDeadline.test.ts`, and the headword and lemma tests. A depth-capped chain keeps the next link. A two-step chain reopens by its stored titles. A synced miss becomes found on the same id, and a repeated miss does not. An English `I` does not fold the way a Turkish locale would. An empty define is not cached, a retry skips the session map, and a timed-out define is an error with nothing opened and no second fetch.

## Phase 6 — Caps that hold, and a pull that can be large

Landed.

The texts quota trigger takes a per-user advisory lock before it sums, and holds that lock until the transaction ends. Two inserts of new ids cannot both read the old total. An id that already exists still skips the check. Saving a text counts and inserts inside one IndexedDB transaction.

`GET /api/sync` returns up to 500 rows of each kind, ordered by id. Deletions are ordered by kind, then id. The client asks for the next page until texts, lookups, contexts, and deletions have each finished. A page adds the rows it carries and removes only ids a tombstone names. An omitted local row stays, including when that page finishes its kind. If a later page fails, earlier pages stay applied, the download is not treated as finished, and unsynced creates and tombstones are still uploaded. A signed-in import reads every page before it tombstones; a page that fails makes the import stop.

A user can store 10,000 lookup rows and 10,000 context rows. A new row past either cap is refused in the browser and by a Postgres trigger. Older rows are not deleted. The note asks the user to remove a history row. Import and bringing guest rows in refuse the whole copy when it would pass the cap.

`docs/description.md` configuration table, the quota paragraph, the store and server data model, the sync GET rule, and the reviewer note about a large history match this.

Left on purpose: the account-request deadline is Phase 8. Page breaks and the other tab are done in Phase 7.

Tests: `src/lib/sync/paging.test.ts`. An intermediate page keeps local rows it did not mention, and so does the page that finishes the kind. Only a tombstone id is removed. The client keeps requesting until deletions are done, and a cursor that does not move forward leaves the pull unfinished. `src/lib/rowCap.test.ts` refuses the row that would pass the cap. The advisory lock is checked against Postgres when a direct connection string is available.

## Phase 7 — Reader fidelity and the other tab

Landed.

A page starts where the previous page ended. The whitespace between sentences, including a blank line, stays on one of the two pages. Offsets stay absolute into the full text. Page length and the context-sentence window are counted in Unicode code points, the same as storage limits, and a split never cuts a surrogate pair.

Another tab on this browser reloads texts and history after a sync, an import, a save, a delete, or a clear. A signal from this tab is ignored here. A signal for a different database is ignored. When the open text is gone, the reader stops offering it.

`docs/description.md` rendering and page model, the context-sentence sentence, and the sync note about other tabs match this.

Left on purpose: the second tab was not cleared against the signed-in account. The account-request deadline is Phase 8.

Tests: `src/lib/text/paginate.test.ts` and `src/lib/text/contextSentence.test.ts`. A paragraph break still shows the blank line, and the pages join back to the original text. A run of emoji has the same length as `charLength`, and each page stays on code-point boundaries. A long emoji window is `CONTEXT_MAX` code points and does not cut a pair. `src/lib/db/tabSignal.test.ts` accepts another tab of the same database and ignores this tab and a different database.

## Phase 8 — A deadline for account requests

Landed.

Each sync download page, each sync upload, and the account-data delete aborts after 30 seconds, once. The attempt is not sent again until the next sync, sign-out, or clear. A page that does not finish is not applied. Pages that already arrived stay, the download is unfinished, and local changes are still uploaded. The queue moves on, so a sign-out flush fails and stays signed in instead of waiting. A clear that does not finish leaves the local database and the preference slot in place.

`docs/description.md` configuration table, the sync-queue paragraph, and the sign-out and clear paragraphs match this.

Left on purpose: sign-out and clear were not run on the signed-in account.

Tests: `src/lib/net/fetchWithDeadline.test.ts`. A fetch that never responds rejects once, and the caller does not try again.

## Where the plan stands

Phases 1 through 8 are in the running app, and `docs/description.md` matches that behavior.

These were out of scope in the plan and are still later work:

- Continuous sync while two devices are both open. Tabs on this browser reload after a local change. Another device sees that change on its next sync.
- Highlighting every inflected form. Highlighting still marks the clicked surface.
- A shared server-side definition cache. Definitions stay in the browser.

Cancel sign-in, delete immediately after save, and a signed-in import were not exercised on the live account, because each would change it. Clearing one tab to watch the other empty was not exercised for the same reason.
