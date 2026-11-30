# Outstanding issues

What [description.md](description.md), [reviews/fable/progress.md](reviews/fable/progress.md), and [personal-notes.md](personal-notes.md) still leave open. Each item is listed once. The last line names the documents that state it.

Priority is how soon the item is worth changing.

- **Medium.** A reader can be left with a stale library, a parked edit, a missed lookup, or a deployment that can be driven past its stated limits.
- **Low.** A documented bound, a cache, or a choice that leaves saved texts in place.

## Contents

- [Two open devices meet on the next sync](#two-open-devices-meet-on-the-next-sync) — medium
- [A text body is written once](#a-text-body-is-written-once) — medium
- [Removing a text leaves that language’s history](#removing-a-text-leaves-that-languages-history) — low
- [The tombstone cap drops the oldest](#the-tombstone-cap-drops-the-oldest) — low
- [Clear data leaves copies on other devices](#clear-data-leaves-copies-on-other-devices) — low
- [The text cap is a shared estimate](#the-text-cap-is-a-shared-estimate) — low
- [Rate limits are per isolate](#rate-limits-are-per-isolate) — medium
- [Definitions stay in this browser](#definitions-stay-in-this-browser) — low
- [Highlighting marks the clicked surface](#highlighting-marks-the-clicked-surface) — low
- [A timed-out request is not retried](#a-timed-out-request-is-not-retried) — medium
- [Cancel sign-in keeps the local account copy](#cancel-sign-in-keeps-the-local-account-copy) — low
- [Session IP and user agent stay stored](#session-ip-and-user-agent-stay-stored) — low
- [Dictionary text is stored up to the body cap](#dictionary-text-is-stored-up-to-the-body-cap) — low
- [The parchment background is undecided](#the-parchment-background-is-undecided) — low

## Two open devices meet on the next sync

**Priority: medium.** An already-open device stays stale until something on that device syncs. The rows are still saved.

Two devices that are both open learn about each other on the next sync. A tab in this browser reloads texts and history after a sync, import, save, deletion, or clear in another tab of the same browser.

[description.md](description.md) (sync rules).

## A text body is written once

**Priority: medium.** A normal edit of a synced passage already stores a new id. The open case is a same-id conflict, which parks the row and can block sign-out.

A second push does not change a text body, a lookup’s surface or sentence, or a context sentence. The same id with a different body is a conflict and stays parked. Titles do update. A stored miss can become a hit on the same history row. Editing a synced passage or its language stores a new id and tombstones the old one in one transaction. Two devices converge on tombstones and on titles. Content of an existing id is still not merged.

[description.md](description.md) (sync rules, reviewer notes).

## Removing a text leaves that language’s history

**Priority: low.** History belongs to the language. Deleting a passage leaves its lookups and context sentences, and that is the current model.

Removing a text deletes that text and writes a tombstone. Lookup history and context sentences for that language stay, including ones from other texts. Deleting the last history row that used a lemma and sentence tombstones that context.

[description.md](description.md) (lookup behavior, reviewer notes).

## The tombstone cap drops the oldest

**Priority: low.** Resurrection needs more than 30,000 deletions and a client that still holds the old create. The one-pull race removes the row again on the next sync.

Past 30,000 tombstones for one user, the oldest is dropped and that id can be inserted again. The deletion just made is the one that is kept. Fable’s S9 is unchanged: the cap is the documented bound.

A pull that has already passed its epoch check can still insert a row once. The tombstone stops the pull after that, and the push removes the row on the server.

[description.md](description.md) (configuration, sync rules, reviewer notes). [reviews/fable/progress.md](reviews/fable/progress.md) (S9).

## Clear data leaves copies on other devices

**Priority: low.** The confirm dialog already says those copies stay. This is disclosed privacy residue, not a silent wipe.

Clear data while signed in deletes this user’s app rows on the server and wipes this browser. Other devices that already downloaded those rows are not told to delete them, because the tombstones go with the wipe. The dialog says those copies stay. The progress note records that dialog as done (S8).

[description.md](description.md) (account, auth lifecycle).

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

**Priority: medium.** Define already offers Try again. A sync page, upload, or account-data deletion that hits 30 seconds waits for the next sync, logout, or clear. The personal note still asks for a fitting message and a fitting retry on each resource.

A define request that hits its 20 second deadline fails once, shows the error and Try again, and does not call Wiktapi again until the user retries. A sync page, sync upload, or account-data deletion that hits its 30 second deadline is not sent again until the next sync, logout, or clear. The Wiktapi token bucket may wait up to 5 seconds from the call, then return 429. That wait is one delay.

The notes ask for a check that each resource has a fitting console message, a fitting message on screen, and a fitting retry policy when it is not immediately available.

[description.md](description.md) (lookup behavior, sync rules). [personal-notes.md](personal-notes.md) (Errors).

## Cancel sign-in keeps the local account copy

**Priority: low.** Unsynced texts stay in this browser’s account database. The guest library does not show them. They upload on the next login of that account.

Cancel signs out without uploading and without deleting that database. Unsynced rows from an earlier session on this browser stay for that next login. Log out still uploads first. If the flush fails, the session stays, and the local rows stay with it. An in-flight sync is dropped after cancel, logout, clear, or close account. A lookup that finishes after sign-out stays out of the guest database.

[description.md](description.md) (auth lifecycle, reviewer notes).

## Session IP and user agent stay stored

**Priority: low.** These columns are session metadata. Close account removes them with the user. Clear data leaves the login, and the rows with it.

Better Auth’s `account` table still has `access_token`, `refresh_token`, and `id_token`. Create and update hooks write null, and a migration clears rows that already had a token. Session `ip_address` and `user_agent` are still stored. Nothing in the app reads them. Closing the account cascades from `user` and removes the account row. Clear data leaves that row.

The token work left the session columns in place. They are not provider credentials.

[description.md](description.md) (data model, reviewer notes). [reviews/security/plan.md](reviews/security/plan.md) (Phase 6).

## Dictionary text is stored up to the body cap

**Priority: low.** Glosses are shown as text. A Wiktapi body under 8 MiB is still cached in this browser, and the trimmed fields inside it keep their length.

Trimmed glosses, and the user’s own passage, are React text children. A hostile Wiktapi response can still put arbitrary strings on screen and into IndexedDB. The server stops reading that response at 8 MiB. The local definition cache is still capped at 100 MB.

The 8 MiB figure is the buffer limit. Fields inside a body under that cap are not cut further.

[description.md](description.md) (reviewer notes). [reviews/security/progress.md](reviews/security/progress.md) (Phase 3).

## The parchment background is undecided

**Priority: low.** This is a visual choice. It does not affect saved data.

The page background is the parchment color in `src/app/globals.css`. Whether that effect should stay is an open decision.
