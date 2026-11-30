# Plan: fixing the correctness review

Work through the issues in `docs/reviews/correctness-issues.md` in the order below. Later phases assume the earlier ones are in place. In particular, do not teach sync about deletes until a write can no longer land in the wrong database, and do not page the pull until deletes are explicit tombstones. Inferring “missing from this response” as “deleted” will wipe a library the first time a response is truncated.

`docs/description.md` is the description of the app as it runs. Update it in the **same change** as the behaviour it describes. Do not leave a phase “done” with the code and the doc disagreeing. `plan.md` is the original design note, not the living spec; leave it unless a phase makes one of its sentences actively misleading, in which case correct that sentence rather than rewriting the build history.

After each phase, update `docs/reviews/correctness-progress.md` in the same change: what landed, what was left on purpose, and which description sections changed. Do not leave the progress note a phase behind.

Each phase lists the end state, the work, how to know it holds, and the description sections to edit. Ship one phase per change so a regression has a small surface.

---

## Decisions this plan already makes

These are the product rules the implementation should follow. They replace the accidental rules the review found.

1. **A delete sticks, on every device that syncs.** Texts and history rows the user removes stay removed. Creating an id and deleting it before the server answers still ends with the row gone.
2. **Text bodies stay insert-once. Titles can change.** Title disambiguation is a real update. Content, lookup surface, lemma, and status are not revised in place.
3. **Preferences are last-accepted-write, but a stale pull must not clobber a newer local edit.** The paste form’s in-progress language is not the preference record.
4. **Import while signed in replaces the account’s texts, lookups, and contexts** with the file, after a confirmation that says so. It is not a silent union.
5. **Guest rows whose id already exists are not dropped on the floor when the body differs.** The guest copy is saved under a new id.
6. **A context sentence is shown while some history row in that language still has that lemma and that sentence.** Deleting the last such row deletes the context. The same sentence is stored once.
7. **Sign-out does not discard unsynced rows.** If the flush fails, stay signed in and show the error.
8. **Close account deletes the server user first.** The local account database is wiped only after that succeeds.
9. **Clear data means the account app rows and the saved preferences.** They are not recreated by the next sync. The sign-in stays.
10. **A stored miss can be retried.** Clicking a not-found history row, Try again, and submitting the same word again all refetch. A 404 is not cached as a successful answer.
11. **The panel shows the lookup that belongs to the text on screen.** A late response must not paint over a newer click or a different text.
12. **Reopen shows the chain that was opened**, including a lemma reached in more than one step. When auto-follow stops because of the depth cap, the next target stays a link.
13. **A request either finishes or fails by a deadline. It is not retried by itself.** One attempt per user action. Try again, and a later sync of rows that are still unsynced, are the only retries. The Wiktapi token bucket still waits at most 5 seconds and then returns 429. That wait is not a backoff loop, and this plan does not replace it with one.

Out of scope: continuous multi-device sync while both are open, highlighting every inflected form, and a shared server-side definition cache. Those are future features in `plan.md`, not repairs.

---

## Phase 1 — Pin writes to the session that started them

**Why first.** Sync, sign-in, and sign-out are racy because `getDb()` follows a global that can change during an `await`, and because click handlers close over an old `session`. Any new merge rule will copy rows into the wrong database until this stops. The sync deadline belongs here too: once every account mutation shares one queue, a `fetch` that never returns would stall sign-out, clear, and deletes together.

**End state.**

- Every storage call captures the Dexie handle (and the user id, or null for guest) at the start of the user action and threads that handle through. `getDb()` after an `await` is not how a write chooses its database.
- `runAccountSync` captures an epoch at start. Before it applies a pull or sends a push, it checks the epoch. Sign-out, cancel, clear, and a user-id change bump the epoch so a late apply does nothing.
- Account mutations share one queue: sync, preference push, remote delete, import-sync, clear, sign-out flush, and the sign-in choice. `"online"` does not start a sync while the sign-in dialog is open or while epoch has been bumped for a teardown.
- Sync and account-data fetches abort after a deadline. This was deferred until paging existed, and is Phase 8. A timed-out page follows the Phase 6 rule: pages already applied stay, the download is unfinished, and the upload still runs.
- Lookup handlers capture `{db, userId, textId, requestId}`. History is written to that database. `setLookup` runs only if `textId` is still the open text and `requestId` is the latest for it. A finished lookup syncs only if that user id is still the session.
- Sign-out: flush on the queue; on failure, leave the session and the local rows in place. On success, wipe the account database, then sign out.
- Close account: `deleteUser()` first; wipe the local account database only after it succeeds.
- `DELETE /api/account/data` runs in one database transaction.
- The session effect does not jump the reader to the newest text when the user id has not changed.

**Work.** `src/lib/db/schema.ts`, the db helpers that call `getDb()` (`unsynced`, `lookups`, `contexts`, `texts`, `definitions`, `clearAll`, `exportImport`, `mergeGuest`), `src/lib/sync/runSync.ts`, `src/components/AppShell.tsx`, `src/app/api/account/data/route.ts`. `fetchWithDeadline` is added here for definition fetches. Account requests use it in Phase 8.

**Done when.** A lookup started signed in cannot insert into `glossamer-guest` if sign-out or cancel finishes first. Cancel during an in-flight pull does not repopulate the account database and does not push guest rows. A failed flush aborts sign-out. Two overlapping clicks cannot show the older definition after the newer one, and cannot show it after the user switches texts. Clearing account data on a failing server leaves all four tables unchanged. The sync deadline in this list is Phase 8.

**Description.** Rewrite the auth-lifecycle diagram and the paragraphs on cancel, sign-out, close account, and clear data. Say that sign-out keeps the session when the flush fails, and that close account does not clear this browser until the server user is gone. Mention the single queue and the epoch only as behaviour: in-flight sync does not apply after those actions. The request deadline is described with Phase 8.

---

## Phase 2 — One preference record, one form draft

**Why now.** Preference bugs are the same race as Phase 1, on a store that is not even partitioned by user. Do this before tombstones so the sync pipeline has one shape: queued local edit, push, pull that respects a dirty flag.

**End state.**

- `pushPreferencesOnly` is gone. Preference changes are queued on the same pipeline as row sync.
- A local edit sets a dirty flag and an `updatedAt` the client remembers. Pull applies server preferences only when the local record is clean. A pull that started before the edit cannot write `localStorage` and then push the old values back.
- The server stores `updated_at` and returns it. A push includes the `updatedAt` the client last saw. If the server row is newer, the push is rejected, the client applies the server row only if it is still clean, and otherwise leaves the dirty local edit for the next attempt. Two devices still converge on the last push the server accepted; one device can no longer roll itself backwards.
- The paste form keeps `draftLanguage` / `draftLanguageLabel` as form state. A sync must not overwrite them while the form is open. Submitting or explicitly choosing a language is what updates the preference.
- A single search hit highlights that row. It does not call `chooseLanguage` and does not push.
- Clear data resets preferences to the defaults (Any, highlighting on) in `localStorage` and deletes the server row, inside the Phase 1 barrier so the next sync does not recreate the previous values.
- Close account and sign-out do not need to scrub preferences for correctness once clear does, and once a new user id pulls its own row. Still reset `localStorage` to defaults on close account so a brand-new account on this browser is not seeded from the closed one before the first pull. Sign-out may keep the last language so the guest session is usable; say so in the doc. Do not let a cancelled sign-in replace guest preferences: if the dialog is cancelled, restore the preference snapshot taken when the dialog opened.

**Work.** `src/lib/preferences.ts`, `src/lib/sync/runSync.ts`, `src/lib/sync/types.ts`, `src/app/api/sync/route.ts`, `src/lib/server/schema/app.ts` (no new columns if `updated_at` is already there; do include it in the payload), `AppShell` language effects, clear and sign-in-cancel paths. Migration only if the payload change needs a backfill: existing rows already have `updated_at`.

**Done when.** Changing highlighting during a pull leaves the new value in place on the server and in the UI. Typing in the language box never writes the account. Clear data followed by a word click does not recreate the old preference row. Cancel sign-in leaves the guest language as it was before the dialog.

**Description.** Replace the preference paragraphs (origin-wide slot, last push wins, clear recreates the row, `pushPreferencesOnly` racing a pull). Document dirty-local vs server `updated_at`, the form draft, and what sign-out, cancel, clear, and close account each do to the slot.

---

## Phase 3 — Deletes and title edits are part of sync

**Why now.** Phases 1 and 2 make a single device stop undoing itself. Other devices still never hear about a delete or a renamed title, and a pull can still resurrect an id. This phase is the protocol change.

**End state.**

- New store `deletions` locally and a `deletions` table in Postgres: `(user_id, kind, id)` with `kind` in `text | lookup | context`, plus `deleted_at`. Small ids only. Keep them; do not infer deletion from “absent in this GET”.
- Deleting a text or a history row writes the tombstone and removes the live row in one local transaction, whether or not `synced_at` was set. The sync queue pushes tombstones and inserts. Pushing a create for an id that is tombstoned locally is a no-op. Applying a pull skips tombstoned ids, so a snapshot taken before the delete cannot put the row back.
- The server applies tombstones by deleting the live row for that user and id, and records the tombstone. `ON CONFLICT` on the tombstone is fine. A later insert of the same id is rejected (the tombstone wins) so a delayed create cannot undo the delete.
- Pull returns tombstones as well as live rows. The client deletes those ids locally and marks the tombstones synced.
- If the pull fails, still push unsynced creates and tombstones. Today a failed `GET` skips the push entirely, which is how a large history wedges new texts.
- Titles: a local rename sets `title_dirty` instead of pretending the row was never synced. Push updates the server title (`ON CONFLICT DO UPDATE` of `title` only, never `content`). Pull copies the server title onto a local row that is not `title_dirty`. Disambiguation still runs, and the suffix it adds syncs.
- Signed-in import, after the confirmation: load the current server ids (a pull that does **not** write the database the import just replaced), replace the local stores with the file, tombstone every server id of that kind that is not in the file, push the file’s rows and the tombstones. Preferences in the file become a dirty local preference and go through Phase 2.
- Guest merge: if the id exists and the body differs, insert the guest row under a new id and say so in the note. If the id exists and the body is the same, skip it. Do not clear the guest copy of a row that was skipped because of a conflict you did not keep.
- Import reports rows it skipped (invalid id, bad status, empty required fields) and refuses lookup or context ids that are not valid ids, instead of truncating them onto a collision.

**Work.** Drizzle migration for `deletions`. Dexie version bump for a `deletions` store and `title_dirty` on texts (absent means false for old rows). `src/app/api/sync/route.ts` GET and POST, `runSync.ts`, `unsynced.ts`, `titles.ts`, `exportImport.ts`, `mergeGuest.ts`, delete handlers in `AppShell`. Extend `DELETE /api/sync` or fold deletes into `POST` so one queued request can carry them; one path, inside the queue, not a best-effort `fetch` beside it.

**Done when.** The two timelines in the review (“create then delete”, “delete during pull”) both end with the row absent locally and on the server. A second device that syncs loses the row too. Two devices that disambiguate the same pair converge on one title after both have synced. Import of a file that omits a server text removes that text from the account. A guest text with a colliding id and a different body survives merge under a new id.

**Description.** Replace “Sync rules”, the insert-only bullets in the reviewer notes, and the import section. The mermaid chart for account sync should show tombstones and title updates. State that content is still not updated, that tombstones are kept, and that import replaces the account.

---

## Phase 4 — Contexts have one identity, and bad rows step aside

**Why now.** Tombstones from Phase 3 are what make “delete the context” a real operation. The unique-index bug is also why sync retries forever; fix it before adding more traffic in Phase 6.

**End state.**

- Dexie upgrade dedupes existing contexts by `(language, lemma, sentence)`, keeping the oldest `created_at`, and adds a unique index on that triple. `addContextIfNew` inserts inside a transaction that relies on the index, so two overlapping lookups store one row.
- Server push: a conflict on `(user_id, language, lemma, sentence)` returns the **existing** id in a settled list (not `accepted` for the loser’s id, and not a silent gap). The client deletes its duplicate and ensures the canonical id is present and synced.
- Deleting a history row tombstones a context when no remaining local lookup in that language has the same lemma and sentence. That tombstone uses Phase 3. Removing a text does **not** by itself remove history or contexts for the language; that sharing stays. Say it in the delete-text confirmation, which is already the intent.
- A row the server rejects is stored with the rejection code and left out of later unsynced batches, so it cannot block the front of the queue. The note names the row (title or surface) and stays until the user deletes it or a retry action clears the code. Unknown database errors are not described as a size limit. A batch that accepts nothing moves on to other ids instead of stopping the whole kind.
- `limitError` is only for quota and length failures the user can act on.

**Work.** Dexie `version(2)`, `contexts.ts`, sync POST conflict handling, `limitFailureFromDbError`, `runAccountSync` batch loop, `AppShell` history delete.

**Done when.** Two devices lookup the same lemma and sentence and each list it once. The losing id does not stay unsynced. Deleting the last history row for that sentence removes the context locally and, after sync, on the other device. Five hundred rejected texts do not prevent a new lookup from uploading.

**Description.** Context store, sync conflict behaviour, and the reviewer note that contexts have no delete path. Document the rejection parking so the “quiet sync” paragraph is no longer “the first rejection is shown as a limit error” for every failure.

---

## Phase 5 — The lookup on screen is the lookup that was saved

**Why now.** Independent of the account protocol except that history writes already go through the Phase 1 database pin. Do it before paging so retry traffic is not a flood of cached misses.

**End state.**

- A history row stores the opened chain: the page titles actually shown, in order. Old rows with no chain keep working. Reopen fetches that chain. If the row has a lemma and the chain does not (old data), reopen also fetches the lemma and any direct form-of target that matches it, comparing case-insensitively in the **text** language rather than the browser locale.
- When the single-target walk hits `FORM_OF_MAX_DEPTH` and one further target remains, that target stays in `pendingLemmas` as a link. The stored lemma remains the last page opened.
- `not_found` is not written into `sessionCache`. Try again, clicking the history row, and submitting the same surface all bypass the in-memory map and refetch. `/api/define` sends `Cache-Control: no-store` for an empty result. Successful definitions may stay publicly cached. IndexedDB still stores hits only.
- Store a definition under the requested headword as well as under `entry.word`, so the next lookup of the clicked surface finds the hit.
- `clearDefineCache()` runs when the user id changes.
- `normaliseHeadwords`, highlighting, and lemma dedup use a case fold for the text language (`segmenterLocale`, and a fixed root for Any), not `toLocaleLowerCase()` with the browser default.
- “Try another form” records, displays, and highlights the word that was submitted.
- A failed link open leaves the entries that were already open and shows the error on that link. It does not replace the lookup with `status: "error"`.
- Clicking a not-found history row refetches. A hit replaces that row’s status and lemma (this is an update of a lookup, which Phase 3 otherwise forbids). Allow this one update: same id, `not_found` → `found`, lemma and chain filled in, `synced_at` cleared, pushed as an update of those fields only. A repeated miss does not insert a second row for that same history click. A new click in the text still appends a row, which is the existing “repeats are allowed” rule.
- Client define fetches and the server Wiktapi fetches (`fetchWord`, `fetchLanguages`) abort after `LOOKUP_FETCH_TIMEOUT_MS`, using the Phase 1 helper. One attempt. The client timeout is a `DefineError`: `lookupLoading` clears, the panel shows the error and Try again, and history and `sessionCache` stay unchanged. The server timeout is a 504 with `Cache-Control: no-store`. `runLookup` does not call the helper again. The token-bucket wait is unchanged.

**Work.** `LookupRow` plus Dexie upgrade, `runLookup.ts`, `reopenHistory.ts`, `fetchDefine.ts`, `definitions.ts`, `words.ts`, `lemmas.ts`, `fetchWord.ts`, `fetchLanguages.ts`, define route cache headers, `DefinitionPanel` and the history handler. Sync POST learns to update a lookup that transitions `not_found` → `found` and to ignore other field changes.

**Done when.** A two-step chain reopens as the same entries. A depth-capped chain still offers the next link. Clicking a stored miss after the word exists shows the entry and the same history row becomes found, including on another device after sync. A Turkish browser locale does not change the headword requested for an English text. A 404 from `/api/define` is not stored by a shared cache. A define request that never responds clears “Looking up…” with an error within `LOOKUP_FETCH_TIMEOUT_MS`, stores nothing, and does not call Wiktapi again until the user retries.

**Description.** Rewrite “Lookup behavior” and the not-found reviewer note: chain stored on the row, reopen rule, depth cap leaves a link, 404s are not cached, history click on a miss refetches and updates that row. Note the case fold. In the Wiktapi proxy section, state the lookup deadline, that a timed-out response is not cached, and that Try again is the only retry. Leave the 5-second token-bucket wait as a wait, not a retry loop. This is the phase that should also correct `plan.md`’s “clicking a not-found row retries” only if you touch that file; the code will then match it.

---

## Phase 6 — Caps that hold, and a pull that can be large

**Why last among the data-model changes.** Paging is unsafe until Phase 3 tombstones exist. Quota locks are independent but easy to get wrong if the sync write path is still changing.

**End state.**

- The texts quota trigger takes a per-user transaction advisory lock before it sums, so two pushes cannot both pass the check. Skip the lock’s critical section only for an id that already exists, as now.
- `saveText` counts and inserts inside one Dexie transaction so a pull applying on another async turn cannot sneak in between the sum and the put. (With Phase 1’s queue, same-tab pull and save already cannot overlap; the transaction still covers a second tab.)
- `GET /api/sync` is paged (by kind, stable cursor on id). The client treats the sync as incomplete until the last page of every kind, including deletions. It never deletes local rows merely because an intermediate page omitted them.
- A pull that fails mid-way does not mark the sync successful and does not drop already-pushed tombstones. Creates and tombstones still push when the pull fails (Phase 3).
- Set a stated cap on lookup rows and context rows per user (pick a number, put it in `src/lib/config.ts`, enforce it in the client and with a server check). Past the cap, the oldest lookups are not silently deleted; the new lookup is refused with a note, same spirit as the text quota. This is what stops a history from growing until the pull cannot return. If you would rather not refuse lookups yet, paging alone is the required part of this phase, and the cap stays a written follow-up — but then the description must keep saying lookups are unbounded.

**Work.** `drizzle/0003_size_limits.sql` successor migration, `texts.ts`, sync GET pagination, `runSync.ts`, config, limit copy.

**Done when.** Two concurrent pushes cannot exceed 20 MiB. A user with more rows than one response can hold still receives a full sync, and an interrupted sync does not delete local texts. The documented cap matches the check.

**Description.** Configuration table, the quota paragraph (lock, so the cap is a real cap), and the sync GET paragraph (paging, cursors, no absence-based delete). Update the reviewer note that a large history wedges every sync.

---

## Phase 7 — Reader fidelity and the other tab

**Why last.** These do not corrupt the account. They are still user-visible incorrect state.

**End state.**

- Page breaks do not drop characters. Break points may still follow sentence spans; the slice for page *n* starts where page *n−1* ended, so the whitespace between sentences stays on one of the two pages. Offsets stay absolute into the full text.
- Page length and the context-sentence window are measured in Unicode code points, the same as storage limits, and never cut a surrogate pair.
- Another tab’s clear, import, or sync applies a reload of texts and history in this tab (BroadcastChannel or equivalent). The open panel does not keep offering a text that IndexedDB no longer holds.

**Work.** `paginate.ts`, `contextSentence.ts`, a small cross-tab signal from the write paths in Phases 1–3, `AppShell` reload on that signal.

**Done when.** A passage paged at a paragraph boundary still shows the blank line. A string of non-BMP characters has the same length in the page counter and in `charLength`. Clearing data in one tab empties the reader in the other without a manual reload.

**Description.** “Rendering and page model” if it states that pages cover the passage. Mention multi-tab only if you describe storage as single-tab today; otherwise a short note under sync is enough: other tabs on this browser reload local rows after a sync, import, or clear.

---

## Phase 8 — A deadline for account requests

**Why after the other phases.** Phase 1 named this deadline, and then left it until the sync path stopped changing. Paging, tombstones, and the lookup update all land in the same requests. A timeout written earlier would have been rewritten with each of them.

**End state.**

- `SYNC_FETCH_TIMEOUT_MS` lives in `src/lib/config.ts`. Each sync download page, each sync upload, and `DELETE /api/account/data` uses `fetchWithDeadline`. One attempt. The aborted request is not sent again until the next sync, sign-out, or clear.
- A download page that never responds does not get applied. Pages that already arrived stay. The download is unfinished, local changes are still uploaded, and the queue moves on. Sign-out’s flush can therefore fail and keep the session.
- A clear-account delete that never responds leaves the local database and the preference slot in place, the same as a failed response.

**Work.** `src/lib/config.ts`, `src/lib/sync/runSync.ts` (`fetchSyncPage` and the push), `AppShell`’s account-data delete.

**Done when.** A sync request that never responds fails within `SYNC_FETCH_TIMEOUT_MS`, does not apply that page, and the next queued account operation still runs. A delete of account data that never responds does not wipe the local database.

**Description.** The sync-queue paragraph and the sign-out and clear paragraphs. Say that a request that does not finish in time fails, the queue moves on, and sign-out does not sit inside the flush. Do not describe automatic retries. Add the constant to the configuration table.

---

## What to update in `docs/description.md`, by section

| Section | Phases |
| --- | --- |
| Auth lifecycle diagram, cancel / sign-out / close / clear | 1, 2 |
| Preferences, `localStorage` | 2 |
| Sync rules, mermaid for account sync, insert-only reviewer notes | 3, 4, 6 |
| Import and guest merge | 3 |
| Data model: lookups, contexts, deletions | 3, 4, 5 |
| Lookup behavior, definition cache, not-found note, Wiktapi proxy deadline | 5 |
| Sync fetch deadline (queue moves on; no automatic retry) | 8 |
| Limits table, quota, unbounded history | 4, 6 |
| Rendering and page model | 7 |

If a phase’s behaviour turns out different from this plan, change this plan and the description together before merging, so the review does not become a third source of truth.

## Tests

Vitest is installed (`npm test` runs `vitest run`). The characterisation tests and the Phase 1 epoch and scope tests are already in the tree. Add tests for the pure functions below. Write those tests first, against the extracted function, and treat a red test as the start of that phase. A full TDD loop through `AppShell`, Better Auth, and IndexedDB would lock in the structure the early phases replace.

The bugs worth pinning are combinations of sync, epoch, and lookup state. A click-through will not show whether a stale pull resurrected a row. Browser tests cannot see “this pull snapshot was taken before the delete” without a fake of the queue, and that fake goes stale as the pipeline changes. After Phase 3, one browser check for each of cancel-sign-in, delete-immediately-after-save, and signed-in import is enough to prove the wiring. Do not start with Playwright, and do not add a browser suite per phase.

Mocking today’s `runAccountSync` or rendering `AppShell` is out. Those tests would be thrown away with the tangle.

| Phase | Write first | Leave to a manual pass |
| --- | --- | --- |
| 1. Session pin | One function: a bumped epoch skips both the pull apply and the push. `fetchWithDeadline`: a fetch that never responds rejects once, with no second attempt, and the caller skips applying that pull. | Sign-out, cancel, and the dialog. |
| 2. Preferences | Dirty local edit vs a stale server row: keep the local edit, accept the server row when clean, reject a push that saw an older `updatedAt`. | The language box and the highlight toggle. |
| 3. Deletes and titles | The timelines from the review: create-then-delete, delete during a pull, title dirty vs server title, import tombstones, guest id collision with a different body. Write these before changing `POST /api/sync`. | — |
| 4. Contexts | Deduping to the canonical id, and deleting a context only with the last history row that used it. | — |
| 5. Lookups | Reopen of a stored chain, depth cap leaving a link, `not_found` becoming `found` on the same id, case fold for the text language. `normaliseHeadwords` is already pure. Also: a cached 404 is not reused on retry, and reopen of a two-step chain requests each stored title. A timed-out define maps to `status: "error"` with nothing opened and nothing written to `sessionCache`; the mapper does not schedule another fetch. | The definition panel layout. |
| 6. Quota and paging | Client rule that an intermediate page never deletes local rows. The advisory lock needs a real Postgres test if one is available. | — |
| 7. Reader | `paginateText` and `contextSentenceForOffset` are already pure. A page boundary that used to drop the gap, and a non-BMP window that stays on code-point boundaries. | The second tab. |
| 8. Account deadline | `fetchWithDeadline`: a fetch that never responds rejects once, with no second attempt. The caller treats that as a failed page or a failed upload and does not apply the missing response. | Sign-out and clear on a live account. |
