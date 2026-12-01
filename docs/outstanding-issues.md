# Outstanding issues

What [description.md](description.md), [reviews/fable/progress.md](reviews/fable/progress.md), [personal-notes.md](personal-notes.md), and [terminology.md](terminology.md) still leave open. Each item is listed once. The last line names the documents that state it.

Priority is how soon the item is worth changing.

- **High.** Critical bugs; anything that leaves data in an inconsistent state; terminology or documentation so confusing that it blocks progress.
- **Medium.** A reader can be left with a stale library, a parked edit, a missed lookup, or a deployment that can be driven past its stated limits.
- **Low.** A documented bound, a cache, or a choice that leaves saved texts in place.

## Contents

- [Clarify terminology](#clarify-terminology) — high
- [Clarify documentation](#clarify-documentation) — high
- [Two open devices meet on the next sync](#two-open-devices-meet-on-the-next-sync) — low
- [Removing a text leaves that language’s history](#removing-a-text-leaves-that-languages-history) — low
- [The tombstone cap drops the oldest](#the-tombstone-cap-drops-the-oldest) — low
- [The text cap is a shared estimate](#the-text-cap-is-a-shared-estimate) — low
- [Rate limits are per isolate](#rate-limits-are-per-isolate) — medium
- [Definitions stay in this browser](#definitions-stay-in-this-browser) — low
- [Highlighting marks the clicked surface](#highlighting-marks-the-clicked-surface) — low
- [A timed-out request is not retried](#a-timed-out-request-is-not-retried) — medium
- [The parchment background is undecided](#the-parchment-background-is-undecided) — low

## Clarify terminology

**Priority: high.**

We need to clarify our terminology, as detailed in [terminology.md](terminology.md), and then update code and docs, including [glossary](glossary.md) and [openapi.yaml](../openapi.yaml).

[terminology.md](terminology.md), [glossary](glossary.md), [openapi.yaml](../openapi.yaml).

## Clarify documentation

**Priority: high.**

Overhaul documentation to make it readable.

[description.md](description.md), [lessons](lessons.md).

## Two open devices meet on the next sync

**Priority: low.** There is no live WebSocket/SSE push between devices, though returning focus or visibility to an open tab triggers a throttled delta sync (at most once every 10 seconds). Two idle screens sitting open side-by-side stay as they are until one gains focus, reconnects, or performs a local action.

A tab in this browser reloads texts and history immediately after a sync, import, save, deletion, or clear in another tab of the same browser (`BroadcastChannel` / `storage` event). Across separate devices, changes arrive on load, `online`, window `focus` / `visibilitychange`, or the next local write.

[description.md](description.md) (sync rules).

## Removing a text leaves that language’s history

**Priority: low.** History belongs to the language. Deleting a passage leaves its lookups and context sentences, and that is the current model.

Removing a text deletes that text and writes a tombstone. Lookup history and context sentences for that language stay, including ones from other texts. Deleting the last history row that used a lemma and sentence tombstones that context.

[description.md](description.md) (lookup behavior, reviewer notes).

## The tombstone cap drops the oldest

**Priority: low.** Resurrection needs more than 30,000 deletions and a client that still holds an unedited `base_rev = 0` create for that evicted id.

Past 30,000 tombstones for one user, the oldest is dropped and that id can be inserted again. The deletion just made is the one that is kept. Fable’s S9 is unchanged: the cap is the documented bound.

A pull slice that has already passed its client epoch check can still apply once before a concurrent local teardown; the tombstone stops later pulls and removes the row on the server.

[description.md](description.md) (configuration, sync rules, reviewer notes). [reviews/fable/progress.md](reviews/fable/progress.md) (S9).

## The text cap is a shared estimate

**Priority: low.** Browser and Postgres use the same estimate. A four-byte character counts as two, so the cap is looser than 20 MB, and the two sides still agree.

The 20 MB text cap counts Unicode code points times two, on the browser and in Postgres. It is not the byte size of the UTF-8 string. A character that occupies four bytes still counts as two. Fable’s C8 is unchanged.

[description.md](description.md) (configuration). [reviews/fable/progress.md](reviews/fable/progress.md) (C8).

## Rate limits are per isolate

**Priority: medium.** Define and languages have a global firewall rule. Sync does not, and every in-process bucket can be multiplied by the number of warm isolates. The auth limiter stays low-impact because sign-in is OAuth only.

Sync, define, languages, the outbound Wiktapi bucket, and Better Auth’s auth limiter each keep their counters in the process. A client that reaches several warm isolates can exceed the nominal sync and define rates. The firewall rule is the only define and languages limit that is global across isolates, and it does not cover `/api/sync`. The deployment can still be used as an open proxy for English Wiktionary lookups, bounded by those queues, by how many isolates are warm, and by Wiktapi.

Fable’s S1 added the in-app sync, define, and languages buckets and records that isolates do not share them. S5, the auth limiter, is unchanged. There is no shared store for it. Sign-in is OAuth only.

[description.md](description.md) (rate limiting). [reviews/fable/progress.md](reviews/fable/progress.md) (S1, S5).

## Definitions stay in this browser

**Priority: low.** The definition cache is rebuilt from Wiktapi. Evicting it does not drop texts, lookups, or contexts.

Definitions are stored in IndexedDB and are never synced. Guest and account caches are separate. They are rebuilt from Wiktapi and can be evicted once the local cache passes 100 MB. Texts, lookups, and contexts are not evicted to make room.

[description.md](description.md) (data model, reviewer notes).

## Highlighting marks the clicked surface

**Priority: low.** Highlighting is page-scoped and follows the lookup case fold. It does not lose data.

Highlighting marks every case-insensitive match of the last clicked surface on the current page. It uses the same case fold as lookup.

[description.md](description.md) (what the user can do, lookup behavior).

## A timed-out request is not retried

**Priority: medium.** Define already offers Try again. A pull slice, push batch, account import, or account-data deletion that hits 30 seconds waits for the next sync, focus, sign-out, or clear. The personal note still asks for a fitting message and a fitting retry on each resource.

A define request that hits its 20 second deadline fails once, shows the error and Try again, and does not call Wiktapi again until the user retries. A pull slice, push batch, account import, or account-data deletion that hits its 30 second deadline is not sent again until the next sync, sign-out, or clear. The Wiktapi token bucket may wait up to 5 seconds from the call, then return 429. That wait is one delay.

The notes ask for a check that each resource has a fitting console message, a fitting message on screen, and a fitting retry policy when it is not immediately available.

[description.md](description.md) (lookup behavior, sync rules). [personal-notes.md](personal-notes.md) (Errors).

## The parchment background is undecided

**Priority: low.** This is a visual choice. It does not affect saved data.

The page background is the parchment color in `src/app/globals.css`. Whether that effect should stay is an open decision.
