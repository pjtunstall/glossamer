# Correctness review (fresh, independent)

Date: 2026-11-25. Scope: whole project at the current working tree.
Reviewed without reading the earlier reviews in `docs/reviews/{security,correctness,style,react}/`.

Verification run during this review: `npm test` — 31 files, 105 tests, all pass
(the two live-database trigger tests pass against Neon); `tsc --noEmit` clean.

Areas examined: the sync protocol end to end (pull paging, push rounds,
tombstones, title and lookup updates, context settlement), preference
reconciliation, import/export, guest merge, the IndexedDB layer and its epoch /
scope guards, quota and cap arithmetic on both sides, the Wiktapi fetch stack,
and the React hooks that drive all of it.

## Findings

### C1. Preference sync livelock: a rejected dirty edit can never be pushed again — High

The push verdict (`src/lib/preferences/reconcile.ts:47-58`) accepts only when
the client's remembered `updatedAt` is at least as new as the server row. After
a rejection, `reconcileRejectedPush` (:61-73) keeps the local record untouched
whenever it is dirty — including its stale `updatedAt`. And a user edit never
advances the base either: `editPreferences` (`src/lib/preferences.ts:61-74`)
copies `current.updatedAt` forward. Pulls don't help, because `reconcilePull`
(:29-40) also returns the local record unchanged while it is dirty.

Consequence: device A edits preferences while device B's newer write reaches the
server. A's push is rejected; A stays dirty with the old base; every subsequent
sync pushes and is rejected again, forever — **including pushes of brand-new
edits made on A later**. Device A's preferences permanently stop syncing in both
directions until the user clears browser data (which resets to a clean record).
Each sync round also wastes a rejected preference write attempt.

Fix options (either resolves it):
- On a rejected push, keep the dirty *values* but rebase `updatedAt` to the
  server row's time, so the next push wins (deliberate last-writer-wins for the
  retry), or
- On a rejected push, adopt the server row even when dirty (server wins; the
  user re-edits on top of a fresh base, and that edit then pushes cleanly).

The current test (`reconcile.test.ts:61-70`) asserts the keep-dirty behavior, so
this is implemented as designed — but the design has no escape from the rejected
state.

### C2. Sign-out flush silently destroys parked rows — Medium

Rows refused by the server for a non-actionable reason are "parked" with
`sync_error` and deliberately excluded from future push batches (`needsPush`,
`src/lib/db/unsynced.ts:13-19`). The storage note promises they "stay on this
device until you delete them or try again"
(`src/lib/sync/contextRules.ts:166-169`).

But sign-out (`requestSignOut`, `src/components/app/useAccount.ts:141-190`)
gates only on `hasUnsyncedRows`, which uses the same `needsPush` filter and
therefore does **not** count parked rows. The flush reports success, then
`clearActiveDatabase` wipes the database — parked rows included. A text that was
refused for exceeding the server quota (but was fine locally) is destroyed
without warning, contradicting the promise in the parked note.

Fix: have the sign-out path check `hasParkedRows` (already exists,
`src/lib/db/unsynced.ts:209-216`) and either block with a prompt ("N items never
reached your account and will be lost") or auto-retry them once before clearing.

### C3. A pushed text with an existing id but different content is acknowledged without being stored — Medium-Low

The texts push loop inserts with `onConflictDoNothing` and then treats mere
existence of the id as acceptance (`src/app/api/sync/route.ts:460-499`). The
client then marks its local row synced (`markTextsSynced`). If the local content
differs from the server's content under the same id, the two silently diverge
forever: pull never overwrites an existing local row (`putMissingRows` inserts
only missing ids, `src/lib/db/unsynced.ts:380-443`), and push never updates an
existing server row.

Texts are immutable in the app, so in normal use ids and bodies always match.
The reachable path is **import**: a hand-edited export file keeps a server id
with changed content; `applyImport` then reports "Replaced the account with this
file." (`src/components/app/useAccount.ts:325-333`) even though the server kept
the old body. Same pattern applies to lookups and contexts.

Fix options: compare a content hash (or the full body) when the id exists and
report a `conflict` rejection instead of acceptance; or, cheaper, have import
mint fresh ids for every imported row (it already tombstones all server ids not
in the file, so reassigning ids would make "replace" literally true).

### C4. Pull-cursor comparison uses JS string order against Postgres collation order — Low-Medium

Server pages are ordered by the database (`orderBy(asc(texts.id))`,
`gt(texts.id, cursor)`), but the client decides whether a cursor "advanced"
using JavaScript's UTF-16 string comparison (`stepId`,
`src/lib/sync/paging.ts:111-117`; also `deletionRank` at :120-134). If the
column collation orders two ids differently than JS does, `advancePull` reports
"stuck" and the pull permanently fails (`pullFailed` on every sync).

Ids are normally `crypto.randomUUID()` (ASCII, where byte order, code-point
order, and UTF-16 order all agree), but `isValidId` accepts any string up to 64
characters, and import files can introduce arbitrary ids — including non-ASCII,
where an ICU collation (case/accent-insensitive ordering) or even UTF-8
byte order (supplementary characters vs. U+E000–U+FFFF) disagrees with JS
comparison.

Fix: either restrict ids to a safe alphabet (`^[A-Za-z0-9_-]+$` would cover
UUIDs and typical nanoids) in `isValidId`, or force byte-wise ordering in the
queries (`COLLATE "C"`), or both. Restricting the alphabet is the simplest and
also tightens S7-style robustness.

### C5. Import success note can overwrite a real failure note — Low

In `applyImport` (`src/components/app/useAccount.ts:325-334`), the
`try { await syncNow(...) } catch` only catches a thrown exception — but
`syncNow` swallows sync failures internally and returns normally (it was called
with `quiet=true`, so even its own "Sync failed" note is suppressed). The import
flow then appends "Replaced the account with this file." and calls
`setStorageNote(note)`, which also clobbers any parked/limit note `syncNow` did
manage to show. The data is not lost (rows stay pending and push on a later
sync), but the message claims a replacement that may not have happened yet, and
can hide a quota warning.

Fix: have `syncNow` return the `SyncResult` (it already receives it) and word
the note from `result.ok` / `result.limitError` instead of assuming success.

### C6. `isTimeoutError` conflates caller aborts with timeouts — Low (latent)

`src/lib/net/fetchWithDeadline.ts:20-22` treats any `AbortError` as a timeout.
`fetchWithDeadline` merges a caller-supplied signal with the deadline signal
(`AbortSignal.any`), so a deliberate caller abort would surface as "Timed out
waiting for Wiktapi" (504). No current caller passes a signal into the Wiktapi
fetches, so this is latent — but the helper's API invites it.

### C7. Large imports don't finish syncing in one pass, and nothing retries — Low

A push run is bounded at 20 rounds × 500 rows per kind
(`src/lib/sync/runSync.ts:396`), i.e. 10,000 rows/deletions per kind per sync.
An import that tombstones more server rows than that (cap is 30,000 tombstones)
or carries more rows leaves the remainder pending with no timer-based retry —
the next sync only happens on the next user action (save, lookup, delete,
sign-in, `online` event). The state is consistent throughout (that's well
handled); it's only completion that stalls. Consider one follow-up `performSync`
when a sync ends with work still pending (`syncRoundContinues` already computes
exactly this signal).

### C8. Quota byte estimate undercounts astral characters — Informational

`estimateTextBytes` (`src/lib/validateLimits.ts:29-42`) counts code points × 2,
and the Postgres trigger uses the identical `char_length × 2` formula, so client
and server agree — good. But a code point above U+FFFF occupies 4 bytes in both
UTF-8 and UTF-16 while being counted as 2, so a user pasting emoji- or
Gothic-script-heavy text could store up to ~2× the nominal 20 MB. The quota is
self-consistent, just nominal; fine to leave, worth knowing.

### C9. `saveText` reports length in UTF-16 units inside a code-point-based limit — Nit

`src/lib/db/texts.ts:79` puts `normalised.content.length` (UTF-16 units) into
the `too_long` error payload, while the limit check and the user-facing message
both count code points via `charLength`. Only the structured payload is
inconsistent; the message shown is right.

## Verified sound (positives)

- **Epoch/scope guards**: the `epoch`/`hold` machinery
  (`src/lib/sync/epoch.ts`, `src/lib/db/scope.ts`) correctly fences in-flight
  syncs across sign-in, sign-out, clear, and the sign-in-choice dialog; `setDbUser`
  bumps the epoch and the sign-out path reopens the hold so a guest session is
  never stuck. Writes captured before a user switch are refused afterwards.
- **Tombstone semantics** are coherent in both directions: push suppresses
  creates against server tombstones (and the same request's own deletions, since
  the deletion loop runs before the tombstone query in
  `src/app/api/sync/route.ts:359-404`); pull never deletes on absence, only on
  tombstones (`rowsAfterPullPage`).
- **Context deduplication** converges: oldest-row-wins with id tiebreak is the
  same rule on both devices (`canonicalContexts`), the server settles duplicate
  sentences onto a canonical id, and the client applies the settlement including
  the canonical-row-missing case.
- **Title disambiguation** is deterministic across devices (synced rows first,
  then `created_at`/id order) and renames mark `title_dirty` rather than faking
  unsynced state.
- **Push-round termination**: the loop stops when a round makes no progress or
  nothing is pending; rejected rows count as progress exactly once because they
  are parked and leave later batches.
- **Pagination of pulls** is cumulative and abort-safe: each page is applied
  independently, a mid-pull failure sets `pullFailed` without corrupting local
  state, and uploads still run.
- **Guest merge** handles id collisions correctly (same body skipped, different
  body reassigned a fresh id) and clears guest rows only after the user-DB
  transaction committed.
- **Lookup request fencing** (`lookupRequestRef` + `lookupIsCurrent`) prevents a
  stale definition from landing after the user switched texts or clicked again;
  the render-phase state resets on `activeId` change are the supported React
  pattern.
- **Orphaned-context cleanup** on history delete removes the context only when
  the last lookup using that sentence goes, and tombstones both rows for sync.
- **Rate limiter arithmetic** (token bucket with serialized waiters, bounded
  queue, deadline-based refusal) is correct and well tested.
