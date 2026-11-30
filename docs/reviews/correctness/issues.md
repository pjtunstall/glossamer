# Correctness review

This review looks for ways Glossamer can reach inconsistent, unexpected, or stuck state across the browser, the route handlers, and Postgres. It was checked against the current code, with `docs/description.md` and `plan.md` used as the statement of intended behaviour.

`docs/description.md` already records several of the sync and auth outcomes below (insert-only merge, best-effort delete, preference resurrection, import-is-not-replace, sticky misses). Those are included here only where the code shows a sharper consequence than the overview: a state that does not heal, a transition that is not actually fenced, or a second machine that does not reconstruct the first. Findings are about behaviour, not about exploitability.

The short version: the app has several implicit state machines, and the sync protocol only knows one of them. A row is either an id the server has never seen, or an id it will never change. Delete, rename, “clear”, and “whose database am I writing?” are not states that protocol can represent, so they are implemented as side effects that race the merge.

---

## Hidden state machines

### 1. Who the browser is writing as

Three stores, switched by different rules:

| Store | Partition | Switched when |
| --- | --- | --- |
| IndexedDB `glossamer-guest` or `glossamer-user-{id}` | Guest, or one Better Auth user id | `setDbUser` |
| `localStorage["glossamer.preferences"]` | The whole origin | Never |
| In-memory definition map in `fetchDefine` | The page, not the user | Never (`clearDefineCache` is unused) |

`activeUserId` in `src/lib/db/schema.ts` is a module global. `getDb()` reads it at the moment of the call. Almost every storage helper does that after an `await`, rather than capturing the database at the start of the user action. The React session, the global, and the Better Auth cookie are three clocks. A lookup that started signed-in can finish against the guest database, and a sync that started against the account can finish by inserting the pull into whichever database is current.

On top of that, sign-in is not a single transition. `AppShell` treats “session user id changed” as just-signed-in (`previousUserIdRef`). If the guest database still has texts, lookups, or contexts, it opens `SignInSyncDialog` and does not sync yet. The dialog’s three edges are bring, discard, and cancel. `window` `"online"` and any already-queued `performSync` are not disabled while the dialog is up. Cancel is specified as “do not push, wipe the local account database, sign out, leave the guest database”. That is only true if nothing else is already inside `runAccountSync`.

Sign-out and close-account are also not one transition. Sign-out pushes, then deletes the local account database even if the push threw, then calls `signOut`. Close-account deletes the local database first, then `deleteUser()`. Clear-account deletes server rows, then the local database, and does not touch preferences.

### 2. A saved row

What the user thinks a text or a history row can do: created, saved to the account, edited, deleted, and the same on every device.

What sync can represent:

- **Absent.** `synced_at === ""`. Eligible to be inserted.
- **Present.** Any non-empty `synced_at`. Pull will not overwrite it. Push uses `INSERT … ON CONFLICT DO NOTHING` and, if the id exists, still returns it in `accepted`, so the client stamps `synced_at` again.

There is no tombstone, no field version, and no “this id was deleted”. `preferences.updated_at` and the server `synced_at` columns are written and then ignored: the pull payload does not include them, and the client never compares them.

So the real lifecycle is an accident of interleaving:

```text
local insert (synced_at "")
    → POST insert, or ON CONFLICT DO NOTHING
        → accepted → mark synced (local fields kept as they are now)
        → rejected → stays unsynced forever
        → unique-conflict no-op → not accepted and not rejected
delete local
    → if synced_at was set: DELETE /api/sync (not queued, errors ignored)
    → if synced_at was "": no remote delete
pull
    → insert any remote id missing locally
    → never delete a local id the server no longer has
```

Title disambiguation is the only in-place edit (`src/lib/db/titles.ts`). It clears `synced_at` so the row will be pushed, and the comment in that file is accurate: the push then “succeeds” without changing the server title. Both sides are marked in agreement and store different titles.

Contexts do not even have a delete edge. Lookups and texts do, but only as a best-effort HTTP call outside the sync queue.

### 3. Preferences

One slot in `localStorage`, one row in Postgres, last successful `POST` wins. Writers, and none of them share a version:

- Guest edits and the language picker (`updatePreferences`, and sometimes `pushPreferencesOnly`).
- `pushPreferencesOnly`, which is not on `syncQueueRef` and can pass a pull that is already in flight.
- `runAccountSync`, which applies the pull to `localStorage` and then pushes whatever `readPreferences()` returns afterwards.
- Import, which writes `localStorage` and then does both of the above.
- Clear-account and close-account, which delete or cascade the server row and leave the browser slot in place, so the next sync inserts it again.

A stale `GET` that started before a newer preference write will put the old values back into `localStorage` and the following `POST` will make them the new server row. The client cannot detect this: `SyncPreferencesPayload` has no `updatedAt`.

### 4. Sync execution

`performSync` chains onto `syncQueueRef`, so two `runAccountSync` calls do not run at once. That queue is not a transaction with the writes that triggered it.

Outside the queue:

- `deleteRemoteText` / `deleteRemoteLookup`
- `pushPreferencesOnly`
- `DELETE /api/account/data`
- `addLookup` / `saveText` / `importGuestData` (they happen before the queued sync, but a sync already past its `GET` will not see them, and a sync already holding its push snapshot will not include them)

`runAccountSync` itself is pull, then `putMissingRows`, then title repair, then up to 20 pushes. Those steps are not restartable as a unit. The `catch` at the bottom reports pulled and pushed counts as zero even when the pull, or a previous round’s marks, already committed.

None of those fetches, and none of `fetchDefine`, `fetchTrimmedWord`, or `fetchLanguageOptions`, pass an `AbortSignal` or any other deadline. The token bucket is the only timer on the way to Wiktapi: it waits at most `WIKTAPI_RATE_WAIT_MS` (5 seconds) and then throws 429. A response that is merely slow, or a connection that never completes, does not throw. `performSync` chains on the previous promise, and sign-out awaits that chain, so one hung `GET` or `POST /api/sync` holds every later sync and the sign-out flush with it. The lookup panel has the same shape: `lookupLoading` stays true until `runLookup` settles, which is “Looking up…” for as long as `fetch` takes.

There is no fencing token tying a sync to a session generation. The `session` value inside `performSync` is the one from the render that enqueued it. An in-flight click handler closes over the same kind of snapshot: after `await runLookup`, it still believes `session.user` is set, and it calls `getDb()` for whoever `activeUserId` is now.

### 5. A lookup

The click path (`runLookup`) and the history path (`reopenHistoryLookup`) are different machines that share a lossy record.

Click path, per candidate from `normaliseHeadwords`, then up to `FORM_OF_MAX_DEPTH` single-target steps:

```text
miss on every candidate → status not_found, lemma null, no context row
network / 429 → status error, nothing written
one entry, no form-of → lemma = that entry's page title
exactly one form-of/alt-of → fetch it and continue
several targets → stop, pending links, lemma null
depth exhausted while one target remains → lemma = last page opened,
    and that further target is not kept as a link
```

Opening a link (`openLemmaLink`) does not continue the auto-follow. It appends one entry and records another history row with the same surface and sentence. The stored lemma is the opened page title, even when that page is itself a form of something else.

What is stored is only `(language, surface, sentence, lemma | null, status)`. Pending links, the chain, and which candidate matched are not stored. Reopen rebuilds them:

- `not_found` returns immediately, no refetch.
- Otherwise it loads the surface entry, then fetches a direct `form_of` / `alt_of` target only if that exact string is some history row’s `lemma` in the same language.
- It does not walk a second step.
- It does not load `row.lemma` unless that string is also a direct target of the surface entry.

`plan.md` says clicking an unsuccessful history row retries it. The code does not. The plan also says a lemma counts as opened when any row in that language has settled it, which the code does implement, so one word’s resolution changes how other words in that language reopen. That set is doing the work of a per-language state machine that is never written down as one.

Definitions sit in a fourth machine with three layers that do not invalidate together:

| Layer | Key | Stores a miss? | Lifetime |
| --- | --- | --- | --- |
| `sessionCache` | requested `lang` + requested word | Yes | Until full reload |
| IndexedDB `definitions` | `entry.word` (Wiktapi page title), not the requested word | No | Until LRU above 100 MB or schema version mismatch |
| `Cache-Control` on `/api/define` | URL | Yes (404 uses the same `public, s-maxage=86400, stale-while-revalidate=604800` as a hit) | Shared cache |

`getDefinition` is consulted before the network and has no age. A hit stored under a different headword than the request will not be found, so the next page load fetches again. A miss stored in the page map will not be fetched again at all.

### 6. Context sentences

A second table, not a field of the history row. Inserted when a lookup is `found` and the lemma is non-null and the sentence is non-empty. Identity on the server is `(user_id, id)` plus a unique `(user_id, language, lemma, sentence)`. Identity in IndexedDB is only `id`; the triple index is not unique (`contexts: "id, [language+lemma], [language+lemma+sentence]"` has no `&`). Nothing in the UI deletes a context. Deleting a history row leaves the sentence in place, and the next lookup that settles the same lemma shows it again via `listContextsForLemma`.

### 7. The reader screen

Not persisted: which text is open, the page index, the open entry, the definitions drawer, highlighting’s on-screen value (the preference is persisted; the React state is a copy). Reload always selects the newest text and page 0.

The screen is also a cache of IndexedDB. Another tab can clear or replace the database while this tab’s `texts` and `history` arrays still show the old rows. New lookups from those ghosts are real writes. The texts themselves are not rewritten unless this tab saves again.

Async results (`handleWordClick`, `handleOpenLemma`, `handleRetry`, `handleTryAlternative`, `handleWordSearch`, `handleSelectHistory`) apply with no generation. Whichever call finishes last writes `lookup`, including after `activeId` has changed and the effect has already cleared it.

---

## Where state goes wrong

### Sync merge cannot express delete or edit

**Delete does not stick, or it sticks on only one side.** `confirmRemoveActiveText` and `handleDeleteHistory` remove the local row, then, only if `synced_at` was already set, fire `DELETE /api/sync` and ignore the response. `runAccountSync` never removes a local row that was absent from the pull.

Two durable outcomes:

1. **The delete is undone.** The remote delete never ran (row not yet acked, or the request failed) or it lost the race to a push that had already snapshotted the row. The next pull inserts the id because it is missing locally. This is the common case, and it heals toward “still there”, which is the opposite of what the user asked for. A text deleted in the same moment it was created is in this bucket: `handleSubmit` syncs it with `synced_at: ""`, and a delete in that window does not call `deleteRemoteText`, so the in-flight insert is the only server write.

2. **A local zombie that will not heal.** The pull snapshot still contains the id, `putMissingRows` inserts it again with a fresh `synced_at`, and the remote `DELETE` then succeeds. Later pulls do not delete local extras, and the row is not unsynced, so it is never pushed. This browser shows a text or history row the account no longer has. Import or clear is the way out; ordinary sync is not. The same window exists for a pull that was in flight before the delete, which `docs/description.md` notes, but the zombie case is the one that does not converge later.

**Titles diverge permanently.** `disambiguateTextTitles` runs on every sync, assigns synced rows first, and on a rename clears `synced_at`. The push then no-ops on the existing primary key and `markTextsSynced` stores the new title with `synced_at` set. The other device, pulling the same ids, does not overwrite its local title. If `created_at` ties, Dexie order is not a merge rule, so two browsers can suffix different rows. The server keeps whatever title arrived first. Export exports the local title.

**Same id, different body, forever.** Import, guest merge, and a hand-edited export can carry a new body for an id the server already has. Both pull and push refuse to overwrite. Merge then deletes the guest copy (`mergeGuestIntoActiveDb` skips existing ids and still clears the guest stores on success). The guest version is gone; the account version is the old one.

NOTE: A text body is written once. A title can change, a stored miss can become a hit on that row, and a different body is parked. See [A text body is written once](../../reviews.md#a-text-body-is-written-once).

**Two devices converge by union of ids.** A text removed on a phone comes back from a laptop that still has it, the next time the laptop syncs, only if the laptop’s copy was unsynced. If the laptop’s copy is synced, it simply never deletes it, and it also never reinserts it onto the server after a successful phone delete. Each device drifts. Lookups behave the same way. There is no sync round that makes “deleted” travel.

NOTE: Two open devices meet on the next sync. Tabs in this browser reload after a local change. See [Two open devices meet on the next sync](../../reviews.md#two-open-devices-meet-on-the-next-sync).

### The sync queue does not cover the operations that race it

`pushPreferencesOnly` is used for language choice and highlighting (`chooseLanguage`, `toggleHighlighting`, import, sign-out). Sequence that loses a newer choice:

1. A sync `GET` is in flight (page load, `"online"`, or the sync after a lookup).
2. The user changes highlighting or language. `localStorage` updates. `POST` with only preferences may even land on the server.
3. The stale `GET` returns and `updatePreferences` writes the old preference over the new one.
4. That sync’s `POST` pushes the old preference, because it calls `readPreferences()` after applying the pull.

`performSync` then copies that preference into `draftLanguage`, `draftLanguageLabel`, and `highlighting`. A background sync therefore resets the paste form’s language while it is open. The form does not have its own draft that is distinct from the account preference.

Clear-account is the same shape, one level up. `confirmClearAccountData` deletes server rows and then the local database. It does not drain or invalidate `syncQueueRef`. A `pushBatch` that already listed unsynced rows will `POST` them after the delete and insert them again (`ON CONFLICT DO NOTHING` does not help, because the rows are gone). Preferences are not in IndexedDB, so they survive the clear either way, and the next push recreates `preferences`. The dialog says texts, history, and context sentences are removed. After the next sync they can be back, and the language and highlighting were never cleared.

Close-account has the mirror image. `confirmCloseAccount` wipes IndexedDB, then `deleteUser()`. If `deleteUser` fails, the local copy is already gone and the server account is still there; the next sign-in pulls it. `localStorage` is not cleared, so a later new user id on this origin is seeded with the closed account’s language and highlighting as soon as something syncs. Sign-out has the flush-then-wipe order: if the flush throws, unsynced rows are still deleted locally and exist on the server only if an earlier push had accepted them.

Import while signed in replaces the local stores, then `pushPreferencesOnly` and `runAccountSync`. Pull runs first, so every server id missing from the file is copied back. The import is a union with the account, not a replace. A `GET` that started before the import applies its snapshot the same way, and can also put pre-import preferences back. Invalid texts and lookups in the file are skipped with no per-row error (`importGuestData`); a single over-long text fails the whole import before the transaction; lookup ids are truncated to 64 characters rather than rejected, so two long ids can collapse to one `bulkPut`. The success note reports how many rows were kept, not how many were dropped.

### Signing in and out can write the other database

`handleSignInCancelGuest` sets the global to the account user, clears that database, and signs out. It does not wait for `syncQueueRef`. Combined with the stale-closure lookup:

- A click that started signed in finishes `recordLookup` after `setDbUser(null)`. `addLookup` and `addContextIfNew` write the guest database. The handler’s closed-over `session.user` is still set, so it enqueues `performSync`. If the cookie is still present, that sync pushes whatever `getDb()` returns now, which can be guest rows, into the account. That is a bring, without the dialog.
- If `putMissingRows` runs after cancel has cleared the account database but before `setDbUser(null)`, the pull fills the account database again. Cancel was supposed to drop this browser’s account copy.
- If it runs after `setDbUser(null)`, the account pull is inserted into the guest database.

`"online"` during the sign-in dialog is enough to start `performSync` before bring, discard, or cancel. Discard is specified as “throw away this browser’s guest rows, then sync the account”. An overlapping sync is harmless only if the account database was empty. If this browser still had unsynced account rows from a crashed session, that sync pushes them before the user chooses, including before cancel, which is specified not to push.

Sign-out’s own `performSync` is awaited, and it re-asserts `setDbUser(userId)` first. Work queued after that await is not covered. `requestSignOut` then clears the account database and signs out. A `recordLookup` that lands in that gap writes the user it still sees in the closure, then a follow-up sync can pull the account back into the database sign-out just cleared, or push into the guest database after the session effect flips the global.

Guest merge (`mergeGuestIntoActiveDb`) aborts before copying if a text is over the character cap or the total would pass 20 MiB, and in that case it leaves the guest database in place. The dialog is already closed. The next full load treats a non-null user id as just-signed-in again (`previousUserIdRef` starts null), so the prompt returns on reload. Until then the user is signed in and the guest rows are not in the account. Definitions are never copied; that part is rebuildable. Ids that already exist in the account database are skipped and then the guest copies are deleted, which drops a guest body that differed (above).

One more cut that is specified and still sharp: sign-out clears the account database and does not copy it into the guest database. If guest rows were discarded at sign-in, the reader is empty until the next sign-in pulls. A failed flush in between has already thrown away unsynced local rows.

### Lookups record a different fact from the one on screen

**Stale completion.** Nothing in the click handlers checks `activeId` or a request id after `await`. Changing texts clears `lookup` in an effect; the late handler sets it again. The history row is recorded for the language captured at click time, and the panel shows that entry on the text that is open now. Two overlapping clicks are both recorded, and the one that finishes last decides the panel, even if it is the earlier click. `lookupLoading` is a boolean, not a lock.

**History reopen is not the click machine.** A two-step chain (surface → intermediate → lemma) stores only the final page title. Reopen asks `collectLemmas` of the surface entry only. The intermediate string is what would have to be in `openedLemmas`; the final lemma usually is not a direct target, so it is not fetched. The panel shows the surface entry and a link for the intermediate, while the context list is loaded for `row.lemma`, the final word. The sentence and the entry the user is looking at belong to different lemmas.

Even a one-step chain depends on exact string match between `form_of` / `alt_of` `word` and the followed entry’s `word`. The history row stores the page title (`response.word`). The reopen check uses the form-of string. Case, punctuation, or a different canonical form means the settled lemma is not opened, and the link is shown as if it had never been followed.

The opened-lemma set is per language, not per chain. Settling *dicho* from any text in that language makes every other history row whose surface points at that exact string auto-open it. That matches the plan’s wording and will surprise anyone who expects a row to remember its own clicks. Combined with the string mismatch, the coupling is both broader than one row and narrower than the chain that was actually followed.

**A miss is sticky, and retry does not mean refetch.** `fetchDefine` writes an empty body into `sessionCache` on HTTP 404 and returns it on the next call. Clicking the word again, or submitting it in “Try another form”, calls `runLookup` again, hits the map, and `recordLookup` appends another `not_found` row. `Try again` is only rendered for `status === "error"`, which is the path that does not fill the map. `reopenHistoryLookup` does not fetch when `status === "not_found"`, so a word added to Wiktionary later stays a miss from history until a reload, and after reload the shared cache can still serve the old 404 for a day (stale for a week). Successful entries in IndexedDB stay until LRU or a schema bump, so an outdated gloss is also sticky, and it is preferred to the network.

**“Try another form” stores a different surface from the one it displays.** `handleTryAlternative` records `surface: trimmed` (the typed form) and then `setLookup` with `surface: lastClicked ?? result.surface`. Highlighting also stays on `lastClicked`, which this handler does not update. The panel says the clicked word was the original; history records the alternative.

**Opening a link can throw away a good entry.** If the follow-up fetch throws, `openLemmaLink` returns `status: "error"` without `opened`. The panel’s error branch returns before rendering entries. The history row for the original click is still there, so the user can reopen it, but the in-memory view they were reading is gone. A 404 on the link keeps `opened` in the object and still sets `status: "error"`, which the panel treats the same way.

**Depth cutoff drops the rest of the chain.** When the single-target walk hits `FORM_OF_MAX_DEPTH` and the last page still points at one word, that word is not added to `pendingLemmas`. The stored lemma is the last page, which is still a form of something the user cannot click. This matches the current description of the code. It is still a terminal state that cannot be resumed, because the next target was never stored.

**Candidate folding follows the browser locale, not the text language.** `normaliseHeadwords` and highlighting use `toLocaleLowerCase()` with no locale argument. In a Turkish locale, `I` lowercases to `ı`. The same click can request a different headword, and fail to highlight, depending on the OS language rather than the text’s language. `collectLemmas` uses the same fold for deduplication, so two targets can collapse into one on that locale only.

**Any (`?`) is a different lookup machine.** The define route omits `lang`, diacritics are not stripped, and eth is not rewritten to thorn. A Latin or Old English word that resolves in its own language can miss under Any, and the miss is then cached as above. History for Any is a separate language key from history for `la` or `ang`.

**A request that never returns is not an error.** Network failures and HTTP 429 do become the error panel, and they are not written to history. A `fetch` that never settles is not on that path: there is no timeout, so there is no error and no Try again. A later click does not abort the earlier one.

That is a different gap from automatic retry. The app does not retry a failed lookup, a 429, or a failed sync `POST`. The user retries a lookup. An unsynced row is sent again on a later sync. A remote delete is not sent again (above). Backoff on top of the token bucket would multiply Wiktapi calls for a click the user can already repeat. The missing behaviour is a deadline, after which the existing error path runs, not another attempt.

NOTE: A request that hits its deadline is not retried by itself. See [A timed-out request is not retried](../../reviews.md#a-timed-out-request-is-not-retried).

On the sync queue the hang is shared. Sign-out awaits `performSync`. A `/api/sync` fetch that never returns never fails the flush, never wipes, never calls `signOut`, and never shows “Could not upload”, because `runAccountSync` has not returned. Preference pushes and the syncs after later lookups wait behind it.

### Contexts split from history, and duplicate quietly

`addContextIfNew` checks the triple and then inserts, with no unique index and no transaction around the check. Two overlapping lookups of the same lemma and sentence (double click, or a click plus a link open) can insert two ids. The panel lists both.

On the server, `ON CONFLICT DO NOTHING` with no target absorbs both the primary key and the `(user_id, language, lemma, sentence)` unique index. The handler then looks up the **id**. A conflict on the triple leaves no row with that id, so the id is neither `accepted` nor `rejected`. The local row stays `synced_at: ""` and is sent again on every sync. Pull inserts the other device’s id beside it. `listContextsForLemma` shows the sentence twice. Nothing ever marks the loser synced.

`listUnsyncedContexts` takes the first 500 unsynced rows in primary-key order, with no cursor and no skip list. If a batch accepts nothing, `runAccountSync` stops the round loop. Five hundred contexts that the server will ignore (or texts the server will keep rejecting) therefore sit at the front of the queue forever, and contexts that sort after them are not uploaded. A single rejected row does not block the other kinds — texts, lookups, and contexts are sliced separately, and any accept continues the loop — but it is included again on every later sync. Every rejection is treated as `limitError`, including a check failure that `limitFailureFromDbError` does not recognise: the fallback message is “Could not save because a size limit was exceeded.” `performSync` shows `limitError` even when `quiet` is true, so one poison row turns every subsequent word click into the same error note.

Deleting a history row never deletes contexts. The sentence remains in IndexedDB and, once synced, on the account, with no API to remove it. The next time that lemma is settled, `contextsForLemma` shows the sentence the user deleted from history. Sentences from a removed text remain as well: texts, lookups, and contexts share a language code and nothing else. Two texts in German share one history and one context list; removing one text does not thin either.

NOTE: Removing a text leaves that language’s history and context sentences. See [Removing a text leaves that language’s history](../../reviews.md#removing-a-text-leaves-that-languages-history).

### Quota, bounds, and a sync that cannot start

The 20 MiB text cap is a check-then-act on both sides.

- `saveText` sums IndexedDB, then `put`s. `putMissingRows` and another tab’s `saveText` can land in between. IndexedDB will hold texts the cap was meant to refuse. Those extras stay `synced_at: ""` if the server rejects them, and every sync reports the rejection.
- The Postgres trigger `texts_enforce_user_quota` sums `texts` in `READ COMMITTED` without locking the user’s rows. Two overlapping inserts (two tabs pushing) can both see the old sum and both commit, so the account can exceed 20 MiB. The trigger also skips the check when the id already exists, which is right for `ON CONFLICT DO NOTHING` and does not stop the race between two new ids.
- Lookups and contexts have no row cap. `GET /api/sync` returns all of them in one response, and `runAccountSync` pushes nothing if that `GET` fails. A history large enough to time out or exceed the platform body limit wedges texts, lookups, contexts, and preferences together. There is no paged pull and no way to delete contexts, so the wedge is not recoverable from the UI except by deleting history rows (best effort, and they come back if the delete races) or clearing the account.

`DELETE /api/account/data` runs four deletes in `Promise.all` and does not wrap them in a transaction. A failure after one delete returns non-OK, and the client keeps the local database. The next successful sync inserts the missing server rows again from this browser. A second device that pulls in the gap sees a partial account.

### Reader and preference edges

**Page breaks drop the gap between sentences.** `paginateText` builds units from trimmed sentence spans. Within a page, `text.slice(pageStart, pageEnd)` still covers the gap. At a page boundary, the next page starts at the next unit’s trimmed `start`, and the previous page ended at the previous unit’s trimmed `end`. The whitespace between them, including a paragraph break, is in neither page. Word offsets for the characters that remain are still absolute (`page.start + token.start`), so the context sentence is taken from the right place in the full text. The missing characters are only missing on screen.

Page size and that sentence-window fallback are measured in UTF-16 code units (`end - start`, `start + CONTEXT_MAX`). Storage limits use Unicode code points (`charLength`, Postgres `char_length`). For BMP text they match. A sentence of 300 code units that contains surrogate pairs is treated as too long and replaced by a window; a window of 300 code units can also cut inside a surrogate pair. That is a rare corrupt context string, not a wrong-word lookup.

**Language choice can commit itself.** When the catalog has loaded and the filter has exactly one match, an effect calls `chooseLanguage`, which writes preferences and, if signed in, `pushPreferencesOnly`. One character that happens to match a single name is an account write. The separate effect that sets `draftLanguageLabel` from `findByCode` can also replace a restored label with the catalog label on screen without writing it, until the next submit or `chooseLanguage`.

**Highlighting and the open text are not part of sync.** Highlighting’s boolean is, but the last clicked surface is not, so a reload cannot restore highlights. The open text is always the newest by `created_at` after the session effect. That effect also always assigns `activeId` to the newest text whenever it runs, not only when the database identity changes.

**`not_found` and `found` with a null lemma share the history row shape.** Null lemma means “miss”, or “several targets and none chosen”, or “single target failed to fetch”. Only `status` distinguishes a miss. A found row with a null lemma is shown like a bare surface, not dimmed, with no record of the pending targets. Reopen can rebuild the links only if the cached entry still has the same `form_of` / `alt_of` list.

---

## Cross-layer timelines

These are the same machines, in the order a session actually runs them.

**Create then delete.** Paste writes IndexedDB, then queues sync. Delete before `accepted` removes the local row and does not send `DELETE`. The push inserts the server row. The following pull does not find the id locally and inserts it. The text is back on both sides.

**Delete during pull.** Sync has the row in the `GET` body. Delete removes it locally and sends `DELETE`. `putMissingRows` inserts the snapshot and marks it synced. `DELETE` then removes the server row. The next sync leaves the local row in place. The account and this browser disagree, and no later sync repairs it.

**Clear data.** Tab A’s sync has already built a push body. Tab B, or tab A itself, calls `DELETE /api/account/data` and clears IndexedDB. The push inserts the rows again. `localStorage` still holds language and highlighting, so a later quiet sync recreates `preferences` even if the text push lost the race.

**Cancel sign-in.** The dialog is open. `"online"` runs `runAccountSync` for the account database. The user cancels. Cancel clears that database and signs out, while the sync may still be in `putMissingRows` or `pushBatch`. Depending on whether `activeUserId` has flipped, account rows land in the guest database, guest rows are pushed to the account, or the account database is repopulated after the wipe. Preferences in `localStorage` may already have been replaced by the pull, so the guest session continues with the account’s language and highlighting even though cancel was supposed to leave the guest profile alone.

**Two devices, one lemma.** Both look the word up offline and sync. Two history rows (allowed) and two context ids for the same sentence. One context insert wins. The other stays unsynced forever and the sentence is listed twice on the device that still has both ids. Deleting the history row on one device does not remove either context, and may not remove the history row on the other.

**Import over a live account.** The file replaces IndexedDB and sets every imported `synced_at` to `""`. Pull inserts server rows the file did not have. Push inserts new ids and does not update old ones. A preference in the file sticks only if no stale pull writes the previous server preference afterwards.

**Hung request.** A word click or a sync `fetch` never completes. The panel stays on “Looking up…”, or sign-out stays inside `await performSync` with no note. A later click does not cancel the first request. Nothing retries it, and nothing needs to: the stuck state is that the attempt never ends.

NOTE: A request that hits its deadline is not retried by itself. See [A timed-out request is not retried](../../reviews.md#a-timed-out-request-is-not-retried).

---

## What stays consistent

These were checked because they are the obvious places for the same class of bug, and the code holds the line.

- App queries take `user_id` from the session, not from the body. A client-chosen id cannot overwrite another user’s row.
- A lookup that throws, including HTTP 429, is not written to history or contexts. The panel keeps the error until another result replaces it.
- Guest merge checks the text cap and the running total before the copy transaction. A failed check does not clear the guest database.
- Text **content** over 20,000 code points is rejected, not truncated, on paste, import, merge, and `POST /api/sync`. Titles and lookup fields are truncated.
- Definition bodies are not written to Postgres, and merge does not pretend to copy them.

NOTE: Definitions stay in this browser. See [Definitions stay in this browser](../../reviews.md#definitions-stay-in-this-browser).
- Dictionary and passage strings go out as React text, not HTML.
- `saveText` captures its Dexie handle before the first `await`, so that one write does not follow a later `setDbUser`. Most other helpers do not.

---

## Spec drift that shows up as behaviour

`plan.md` still says the first version has no way to delete history, and that clicking a not-found history row retries the lookup. The app does delete history rows (local always, remote best effort) and does not retry a stored miss. The plan’s “exchange rows, existing ids left alone” and “server preferences replace local ones” are what the code does; the gaps above are what that rule cannot say.

`docs/description.md` matches the code on insert-only sync, best-effort delete, preference resurrection, cancel and sign-out wiping local account data, import followed by pull, sticky 404s, and contexts having no delete. The behaviour that document does not spell out, and that this review treats as the actual correctness risk, is:

- A remote delete that overlaps a pull can leave a permanent local zombie, not only a temporary resurrection.
- `activeUserId` is sampled after every `await`, so sign-out and cancel can move writes and whole pull snapshots across the guest and account databases.
- `pushPreferencesOnly`, remote delete, and account clear are outside the sync queue, so a stale pull can revert preferences and a stale push can undo a clear.
- Reopen does not reconstruct an auto-followed chain, and it compares form-of strings to page titles.
- A context triple that already exists on the server is neither accepted nor rejected, so it retries forever and can duplicate on screen.
- In-flight lookup results are applied with no generation, so the open panel can belong to a text the user has already left.
- Define, language-list, and sync fetches have no deadline. A hung request leaves “Looking up…” up, or holds the sync queue including an awaited sign-out flush. Automatic retry is absent on purpose; the gap is that the attempt never fails.

NOTE: A request that hits its deadline is not retried by itself. See [A timed-out request is not retried](../../reviews.md#a-timed-out-request-is-not-retried).
