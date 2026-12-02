# Remaining sync bugs and performance gotchas

Snapshot of open sync bugs, old-vs-new sync mismatches, and sync performance bottlenecks identified at the end of the offline-first, multi-device sync line of development (preserved here for future reference).

## 1. Bugs and mismatches (old sync vs. revision-based sync)

### Real bugs

#### 1. `preferencePushVerdict` arguments are swapped in `POST /api/sync`
- **Where:** `src/app/api/sync/route.ts:347-350` vs. `src/lib/preferences/reconcile.ts:61-72`.
- **Detail:** `preferencePushVerdict` has signature `(clientUpdatedAt, serverUpdatedAt)`, but `POST /api/sync` passes `(initialPrefs?.updatedAt, clientUpdatedAt)` — reversing the arguments.
- **Effect:**
  - A fresh device that has never seen server preferences (`clientUpdatedAt = null`) overwrites an existing server row instead of being rejected.
  - A stale client (`clientUpdatedAt < serverUpdatedAt`) overwrites the newer server row.
  - A client pushing after server preferences were cleared (`initialPrefs === null`, `clientUpdatedAt !== null`) gets rejected.

#### 2. Delta pull deletes a newer offline re-created context before push can resurrect it
- **Where:** `src/lib/db/unsynced.ts:497-516` vs. `src/app/api/sync/route.ts:989-993`.
- **Detail:** `POST /api/sync` supports clean resurrection of a tombstoned deterministic context when `createdAt >= deletedAt`. However, `applyDeltaPullSlice` runs *before* push and deletes any matching local context unconditionally when a remote tombstone arrives.
- **Effect:** If Device A deleted a context at 10:00 and Device B looked up the same word in the same sentence offline at 11:00 (`!local.synced_at`), Device B's pull deletes its 11:00 local row before push ever runs.
- **Fix if keeping sync:** Guard the delete in `applyDeltaPullSlice` with `if (local && !local.synced_at && local.created_at >= fromIso(del.deletedAt)) continue;`.

#### 3. `epochMismatch` on push pulls the new epoch but does not retry pushing in that pass
- **Where:** `src/lib/sync/runSync.ts:490-493, 597-619`.
- **Detail:** When `POST /api/sync` returns `epochMismatch: true`, `runAccountSync` sets `needsFollowUpPull = true`, breaks out of the push loop, runs the follow-up pull (which resets dirty rows to `base_rev = 0`), and returns `{ ok: true, more: false }` without pushing those rows.
- **Effect:** Sign-out survives because `requestSignOut` checks `hasUnsyncedRows` and runs a second pass, but a regular sync leaves dirty edits sitting locally until the next sync trigger (contrary to `docs/description.md`, which says the pass restarts to push after resetting).

### Leftovers and doc-vs-code mismatches

#### 4. Synced tombstones in browser `db.deletions` are unused deadweight
- **Where:** `src/lib/db/unsynced.ts:386-447, 511-516`; `src/lib/db/texts.ts:111`; `src/lib/db/lookups.ts:122-135`.
- **Detail:** In the old full-pull sync, local synced tombstones stopped full pulls from resurrecting locally deleted rows. Under revision-based delta sync, every reader of `db.deletions` (`listUnsyncedDeletions` and `applyDeltaPullSlice`) filters to `!row.synced_at` — nothing ever reads a synced tombstone (`synced_at !== ""`). Yet `markDeletionsSynced`, `suppressTombstonedIds`, `applyForkedTexts`, and `applyDeltaPullSlice` all persist synced tombstones indefinitely, and guest mode writes tombstones even though it never syncs.
- **Fix if keeping sync:** Delete tombstones from `db.deletions` once acknowledged (`markDeletionsSynced`), stop writing synced tombstones during pull, and skip writing tombstones in guest mode.

#### 5. `contextId` does not NFC-normalize
- **Where:** `src/lib/sync/contextId.ts:139-146`; `src/lib/validateLimits.ts:240-279`.
- **Detail:** `docs/description.md` and `docs/new_syncing_rules.md` state that `contextId(language, lemma, sentence)` hashes the NFC-normalized triple, but neither `contextId` nor `normalizeContextFields` calls `.normalize("NFC")`.
- **Effect:** NFD vs. NFC text across platforms can hash to different IDs and fail to deduplicate across devices.

#### 6. `POST /api/account/import` keeps old `preferences` when omitted from the file
- **Where:** `src/app/api/account/import/route.ts:194-252`.
- **Detail:** `docs/description.md` and `openapi.yaml` say `POST /api/account/import` deletes `preferences` when absent from the export JSON, but the route actually keeps `existingPrefs` intact in Postgres and returns it.

---

## 2. Sync performance gotchas

### Server-side (Postgres / Neon)

#### 1. Sequential per-row savepoints and queries while holding `account_sync FOR UPDATE`
- **Where:** `src/app/api/sync/route.ts:419-1045`.
- **Detail:** For batches of up to 500 items per kind:
  - **Deletions:** 4 round-trips per item (`SAVEPOINT` + `DELETE` live row + `INSERT ... ON CONFLICT` tombstone + `RELEASE SAVEPOINT`) = up to 2,000 round-trips.
  - **Contexts (N+1):** Unlike `texts` and `lookups`, `contexts` does not pre-fetch existing IDs with `inArray`; it executes `SELECT ... LIMIT 1` per row (`route.ts:995-1002`), plus savepoint + optional tombstone delete + insert = 4–5 round-trips per row.
  - **Lookups and texts:** 3 round-trips per item for per-row savepoint + insert/update.
  - **Per-row cap/quota triggers:** `lookups_enforce_user_cap`, `contexts_enforce_user_cap`, and `texts_enforce_user_quota` run `SELECT count(*)` or `SUM(octet_length(...))` for every inserted row (including during chunked bulk inserts in `POST /api/account/import`).
- **Effect:** Fine for single-lookup syncs, but a 500-row guest merge or large offline flush over Neon TLS latency runs 1,500–2,500 sequential round-trips, taking several seconds and risking `SYNC_FETCH_TIMEOUT_MS` (30s).

#### 2. Full pulls (`since = 0`) download up to 30,000 historical tombstones
- **Where:** `src/app/api/sync/route.ts:176-184`.
- **Detail:** A fresh sign-in or compacted resync (`since = 0`, `full=1`) still queries and pages through `deletions` — up to 60 extra HTTP round-trips at `MAX_DELETIONS` just to store unused synced tombstones in IndexedDB. On a full pull, `deletions` can be skipped because deleted rows are absent from the live tables, and any stale dirty `base_rev = 0` row on the client is still suppressed by `POST /api/sync`.

#### 3. Empty accounts (`serverLastRev === 0`) miss the `GET /api/sync` fast path
- **Where:** `src/app/api/sync/route.ts:144`.
- **Detail:** `if (since >= serverLastRev && serverLastRev > 0)` forces accounts with zero rows (`since = 0, serverLastRev = 0`) to run all four table queries on every load/focus sync instead of returning immediately. Because all written revisions are `>= 1`, `if (since >= serverLastRev)` is sufficient.

### Client-side (IndexedDB / React)

#### 4. Repeated full-table `.toArray()` scans on every word click and focus sync
- **Where:** `src/lib/db/unsynced.ts`, `src/lib/db/titles.ts`, `src/lib/sync/runSync.ts`, `src/lib/db/lookups.ts`.
- **Detail:** Dexie has no index on `synced_at`, so every `runAccountSync` (every word click and every 10-second tab focus) runs:
  - `disambiguateTextTitles` (`runSync.ts:452`): full `db.texts.toArray()` (up to 20 MiB of passage content), even when 0 texts were pulled or edited.
  - `pushBatch` (`runSync.ts:150-155`): full `.toArray()` on all four stores (`texts`, `lookups`, `contexts`, `deletions`).
  - End-of-round `stillPending` check (`runSync.ts:588-592`): another four full `.toArray()` scans.
  - `applyDeltaPullSlice` (`unsynced.ts:483`): full `db.deletions.toArray()` on every slice.
  - `deleteLookup` (`src/lib/db/lookups.ts:102-103`): full `db.lookups.toArray()` + `db.contexts.toArray()` instead of querying the existing `language` / `[language+lemma]` indexes.

#### 5. `syncNow` reloads `texts` twice and broadcasts to other tabs even on no-op syncs
- **Where:** `src/components/app/useLibrary.ts:165-179`.
- **Detail:** Even when `pulled` and `pushed` are all 0 (the common case on window `focus`/`visibilitychange`), `syncNow` unconditionally calls `announceLibraryChange`, `reloadTextsFromDb` (`listTexts`), a second `listTexts`, and `listLookupsForLanguage`, causing unnecessary IndexedDB reads and cross-tab reloads.
