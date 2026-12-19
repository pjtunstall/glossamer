# Simplification plan

This plan lists code that can be simplified without changing how the app behaves. Each slice names the tests to add first, the files that slice may edit, and the work that waits until those tests pass.

Keep one coordinating chat for the order of slices. A separate chat may take a slice only when that slice’s files do not overlap another slice that is still open. The coordinating chat owns [description.md](description.md), [glossary.md](glossary.md), [openapi.yaml](../openapi.yaml), and this file.

Do not start a later slice until the earlier gate for that slice is merged. Do not change user-visible behaviour. If a cleanup would change behaviour, stop and leave it for a separate decision.

Mark fallback and legacy support with a comment. The comment should say that the code exists for a browser that still has earlier data, and that a reader who only wants the current app can skip it.

## Contents

- [How to use this plan](#how-to-use-this-plan)
- [What stays as it is](#what-stays-as-it-is)
- [Current tests](#current-tests)
- [Slice 1. Dead sync leftovers](#slice-1-dead-sync-leftovers)
- [Slice 2. Lookup helpers](#slice-2-lookup-helpers)
- [Slice 3. Dialogs](#slice-3-dialogs)
- [Slice 4. Guest store and server routes](#slice-4-guest-store-and-server-routes)
- [Slice 5. Import and bring](#slice-5-import-and-bring)
- [Slice 6. Form-of walk](#slice-6-form-of-walk)
- [Slice 7. Shell hooks](#slice-7-shell-hooks)
- [Slice 8. Old browser data](#slice-8-old-browser-data)
- [Order and parallel work](#order-and-parallel-work)

## How to use this plan

1. Finish slices in the [order](#order-and-parallel-work) below, unless a slice is marked as able to run beside another.
2. Add the tests named in the slice. Run `npm test`. Then do the simplification.
3. Update [description.md](description.md) only when the coordinating chat merges a slice that changes a documented path, name, or limit.
4. Update [openapi.yaml](../openapi.yaml) when a slice changes an HTTP route, request, response, status, or documented limit. `src/lib/server/openapiPaths.test.ts` checks paths and methods.
5. Mark the slice done in this file when the tests pass and the simplification is merged.
6. When a slice edits a fallback or a legacy path, add the comment named above if that path does not already have one.

A separate chat should receive: this file, the slice number, and the instruction to edit only the files listed for that slice.

## What stays as it is

These parts are large because the app needs them. Leave them unless a later decision accepts a behaviour change.

- Guest IndexedDB and signed-in HTTP, behind `LibraryStore`
- The custom library stream client in `src/lib/realtime/browserClient.tsx`
- The Wiktapi proxy: token bucket, the second request for language Any, trimming, and cache headers
- Scroll-fade measurement in `DefinitionPanel` and `globals.css`
- Recent-session checks, reauth, and the pending import file
- `POST /api/lookups` accepting `looked_up_at` and `status: "not_found"`. The signed-in client sends neither. Route tests use both.
- Old browser data paths: Dexie versions 1 to 7, deletion of `glossamer-user-{id}`, the old palette keys and `"rose"`, the guest fallback from `glossamer.preferences`, and history reopen for a row with no `chain`. A visitor who opened the site at an earlier stage may still have that data in this browser. Mark each of those paths with a comment that a reader of the current app can skip.

## Current tests

`npm test` runs `tsc --noEmit`, then Vitest. Vitest runs in Node for `src/**/*.test.ts`. Dialog tests are `src/**/*.test.tsx` and use happy-dom. `vitest.setup.ts` loads `fake-indexeddb` for the whole suite.

Already covered: lookup helpers, the form-of walk in `runLookup.test.ts` and `chain.test.ts`, pagination, titles, export parsing, the guest store, guest IndexedDB upgrades in `guestDb.test.ts`, pending-import storage, account-store fetch and retry, the server routes when `DATABASE_URL` is set, guest and signed-in library writes in `libraryParity.test.ts`, import and bring policies in `importBringParity.test.ts`, `GET /api/preferences`, OpenAPI paths and methods in `openapiPaths.test.ts`, the confirm, bring, reauth, and sign-in dialogs, and the shell hooks in `useLibrary.test.tsx`, `useLookup.test.tsx`, and `useAccount.test.tsx`.

Not covered: `AppShell` and `DefinitionPanel`.

## Slice 1. Dead sync leftovers

**Status.** Done.

**Gate.** None. This slice can start at once.

**Files.** `src/lib/lookup/chain.ts`, `src/lib/lookup/chain.test.ts`, `src/lib/limitMessages.ts`, `src/lib/config.ts`.

**Tests first.** None beyond the current suite. After the deletions, `chain.test.ts` must no longer mention `resolveHistoryMiss`.

**Simplification.**

- Delete `resolveHistoryMiss`. Nothing in the app calls it. The function still uses the names `synced`, `promote-synced`, and `promote-unsynced`.
- Delete `batch_too_large`, `batchTooLargeMessage`, and the matching branch in `messageForLimitCode`. The message still says “Too many items in one sync request.”
- Delete `messageForLimitCode` if a search still finds no caller.
- In `limitMessages.ts`, drop the comment that a failed item was “synced”.
- In `config.ts`, replace “account sync” and “sync id” with wording that matches current storage.

**Done when.** `npm test` passes, and a search for `resolveHistoryMiss`, `batch_too_large`, and `promote-synced` finds nothing in `src/`.

**Separate chat.** Yes, if no other open slice edits `chain.ts` or `chain.test.ts`. Slice 2 also edits those files, so run slice 1 first.

## Slice 2. Lookup helpers

**Status.** Done.

**Gate.** Slice 1 is merged.

**Files.** `src/lib/lookup/fetchDefine.ts`, a new `src/lib/lookup/fetchDefine.test.ts`, `src/lib/lookup/chain.ts`, `src/lib/lookup/chain.test.ts`, `src/lib/lookup/runLookup.ts`, `src/lib/lookup/reopenHistory.ts`, `src/lib/lookup/runLookup.test.ts`.

**Tests first.** Add `fetchDefine.test.ts` before inlining the cache helpers. Cover:

- A hit with at least one entry is stored in the session cache
- An empty result is not stored
- `bypassSession: true` skips the session cache
- An Any response with no language name is returned and not stored

Keep the current `runLookup.test.ts` cases for auto-follow, several targets, and history reopen. Add a case where an opened lemma link itself has one further target. Opening a link must leave that further target as a link, and the lookup must stop there.

**Simplification.**

- Share one `fetchFirstHit` between `runLookup.ts` and `reopenHistory.ts`.
- Inline `chainReopenRequests`. It only copies the array.
- Inline `readSessionCache` and `storeDefineInSession` in `fetchDefine.ts` once the new tests cover that policy.
- Drop unused fields `writeSessionCache` and `scheduleRetry` from `lookupFailureResult` if callers still ignore them.
- In `openLemmaLink`, use one branch for one further target and for several. Both branches currently keep the opened page as the lemma and leave the further targets as links.

**Done when.** Lookup tests pass, including the new `fetchDefine` tests and the opened-link case.

**Separate chat.** Yes, after slice 1, if slice 6 is not open. Slice 6 also edits `runLookup.ts` and `chain.ts`.

## Slice 3. Dialogs

**Status.** Done.

**Gate.** None for the tests. The shared modal helper waits until those tests pass.

**Files.** `src/components/SyncDialogs.tsx`, `src/components/AuthControls.tsx`, new dialog test files, `vitest.config.ts`, `package.json`. CSS class names in `src/app/globals.css` only if this slice also renames `sync-dialog`.

**Tests first.** Vitest currently has no DOM. Add a DOM environment for these tests, or extract the open, confirm, and cancel decisions into functions that Node can run. Cover:

- Confirm dialog: open, Confirm, Cancel, and dismiss
- Bring dialog: Bring, Leave, and dismiss. Dismiss must Leave.
- Reauth dialog: provider buttons and Cancel
- Sign-in dialog: open and close

**Simplification.**

- Share one helper that opens and closes a `<dialog>` from an `open` flag.
- Rename `sync-dialog` only after the dialog tests pass. Update CSS with the components.

**Done when.** Dialog tests pass, and Confirm, Bring, Leave, reauth, and sign-in still dismiss as they do today.

**Separate chat.** Yes. This slice does not edit lookup or store files. Do not rename CSS in a second chat while this slice is open.

## Slice 4. Guest store and server routes

**Status.** Done.

**Gate.** None for the parity tests. Shared helpers wait until those tests pass.

**Files.** New parity tests, `src/lib/store/guestStore.ts`, `src/lib/store/guestStore.test.ts`, `src/app/api/texts/route.ts`, `src/app/api/texts/[id]/route.ts`, `src/app/api/lookups/route.ts`, `src/app/api/lookups/[id]/route.ts`, `src/lib/server/accountRoutes.test.ts`, `src/lib/validateLimits.ts`, `src/lib/db/titles.ts`, `src/lib/contextStillUsed.ts`. Add `GET /api/preferences` coverage in `accountRoutes.test.ts`.

**Tests first.** Run the same create, update, delete, lookup, promote, and context cases against `GuestStore` and against the route handlers. Compare stored rows, titles, context lists, and error codes. Include:

- Duplicate titles
- Text quota and lookup or context row caps
- Create with the same id twice
- A context sentence kept while two lookups share it, and removed when the last of those lookups is deleted
- Promote `not_found` to `found`
- `GET /api/preferences` returns the row written by `PUT`

Record any guest and server difference the tests find. Title uniqueness and `updated_at` on delete already differ. Do not “fix” those differences in this slice unless a later decision says to.

Guest store tests today use a hand-written fake Dexie. That is enough for store rules. Slice 8 adds a real IndexedDB stand-in before changing `src/lib/db/guestDb.ts`.

**Simplification.** Share only the pure rules: field clamps, title allocation, context ids, and the check that asks whether a context sentence is still used. Keep IndexedDB writes and Postgres writes in their current files.

**Done when.** Parity tests pass, `GET /api/preferences` is tested, and guest and signed-in writes still follow the rules those tests record.

**Separate chat.** Yes, beside slice 3. Do not run this beside slice 5 if both would edit validation helpers. Prefer slice 4 first.

## Slice 5. Import and bring

**Status.** Done.

**Gate.** Slice 4 is merged, or this slice does not edit files that slice 4 still has open.

**Files.** `src/lib/db/exportImport.ts`, `src/lib/db/exportImport.limit.test.ts`, `src/lib/db/libraryPayload.ts`, `src/lib/importBringParity.test.ts`, `src/lib/server/bringGuest.ts`, `src/lib/server/bringGuest.test.ts`, `src/lib/store/guestStore.ts` only for the remapping after `parseExportPayload`.

**Tests first.** Extend the import and bring tests so both policies are asserted side by side:

- Import refuses a file over a cap and leaves stored rows as they are
- Import skips an invalid row and reports it
- Bring mints a new id for a missing or duplicate id
- Bring skips an oversized text instead of refusing the whole payload
- Both keep the earliest of two context sentences with the same language, lemma, and sentence

**Simplification.** Share parsing helpers only where the two policies already agree. Keep two policy objects, one for import and one for bring. Import still refuses a file over a cap. Bring still mints ids and still skips an oversized text.

**Done when.** The side-by-side tests pass, import and bring still skip or refuse as they do today, and [openapi.yaml](../openapi.yaml) still matches those routes.

**Separate chat.** Only after slice 4 is merged.

## Slice 6. Form-of walk

**Status.** Done.

**Gate.** Slice 2 is merged.

**Files.** `src/lib/lookup/runLookup.ts`, `src/lib/lookup/chain.ts`, `src/lib/lookup/chain.test.ts`, `src/lib/lookup/runLookup.test.ts`.

**Tests first.** Extend lookup tests to cover:

- The depth cap leaves one further target as a link
- A missing next page leaves that target as a link
- Several targets stop the walk
- A failed follow-up fetch is an error with nothing opened, matching the panel today

A missing next page is an empty define result. The miss keeps the pages already opened and leaves the target as a link. A failed follow-up is a network error, a timeout, or a non-404 HTTP error. That failure shows an error with Try again, and the panel opens nothing. A failed lemma-link open keeps the pages already opened.

**Simplification.** Let `runLookup` use the same step decisions as `walkFormOfChain` after each fetch. Keep fetching one page at a time, and decide the next step from the page just opened.

**Done when.** The new walk tests pass, and a click still opens the same pages and links as today.

**Separate chat.** Only after slice 2 is merged, and only if slice 2 is not still editing these files.

## Slice 7. Shell hooks

**Status.** Done.

**Gate.** Slices 1 to 3 are merged. Dialog tests from slice 3 may land first if this slice needs a DOM environment.

**Files.** `src/components/shell/useLibrary.ts`, `src/components/shell/useLookup.ts`, `src/components/shell/useAccount.ts`, `src/components/AppShell.tsx`, new hook tests, `vitest.config.ts` if the DOM environment is not already present. Pure helpers already extracted, such as `followTextRemoval.ts`, `readerPath.ts`, `libraryChannel.ts`, and `historyPage.ts`, may gain tests. Do not rewrite the hooks until the hook tests pass.

**Tests first.** Add hook tests with a fake `LibraryStore`. Cover:

- Guest boot and signed-in boot
- Sign-out with an open draft: the form stays, and save creates a new guest text
- An unchanged edit closes the form and writes nothing
- A 409 on save shows the passage from the server
- Delete text: the row disappears at once; a failed delete restores it; a stale list reload does not bring it back
- A word click records a found lookup and does not record a miss
- History delete: the row disappears; a failed delete restores it
- A library event, a `BroadcastChannel` message, and a focus refresh each reload the lists they reload today
- Import, export, clear data, and close account, including resume after a recent-session check

**Simplification.** After those tests pass, give the three reload paths one shared reload function. Each path must still reload the same lists:

- A `BroadcastChannel` message reloads texts and history. It does not reload preferences.
- A focus refresh keeps an unchanged newest history page.
- A lookup event reloads history only when the open text uses that language.

Leave the address-bar updates that run during render until a later change. They are easy to break and already have `readerUrlFix` tests.

**Done when.** Hook tests pass, and boot, save, delete, lookup, and the three reload paths still match the cases above.

**Separate chat.** No. Keep this slice in the coordinating chat.

## Slice 8. Old browser data

**Status.** Done. Keep the old-data paths. The site link was shared while the app was still changing, so a visitor may still have earlier browser data.

**Gate.** Slices 6 and 7 are merged. This slice first adds a real IndexedDB stand-in. Slice 4 left that stand-in for this work.

**Files.** `src/lib/db/guestDb.ts`, `src/lib/store/guestPreferences.ts`, `src/lib/store/guestPreferences.test.ts`, `src/lib/palette.ts`, `src/lib/lookup/chain.ts`, `src/lib/lookup/chain.test.ts`, `src/lib/lookup/reopenHistory.ts`, `src/lib/lookup/runLookup.test.ts`, `src/lib/pendingImportPayload.test.ts`, `vitest.config.ts`, `package.json`, a Vitest setup file, and new guest database tests.

**Tests first.** Install `fake-indexeddb` and load it for the whole Vitest suite, so Node tests have a real `indexedDB`. Then:

- Open `glossamer-guest` databases at versions 1, 5, 6, and 7, upgrade to the current version, and assert texts, lookups, contexts, and indexes
- Cover the preference reads: `glossamer.preferences.guest`, `glossamer.preferences`, `glossamer.palette`, and the old `"rose"` value
- Cover a history reopen that has a stored `chain`, and a history reopen for a row with no `chain`
- Make both pending-import cases run. The round-trip uses the stand-in. The missing-IndexedDB case hides `indexedDB` for that test only, then restores it

**Simplification.** Leave the old-data paths in place:

- Keep Dexie versions 1 to 7, including the version 6 upgrade
- Keep deleting `glossamer-user-{id}` on sign-in and close account
- Keep reading `glossamer.palette`, the old `"rose"` value, and the guest fallback from `glossamer.preferences`
- Keep the history reopen path for rows with no `chain`

Add a comment on each of those paths. The comment should say that the code is for a browser that still has earlier data, and that a reader of the current app can skip it.

**Done when.** The upgrade, preference, reopen, and pending-import tests pass, those old-data paths still behave as they do today, each path has that comment, and `npm test` reports no skip from the pending-import pair.

**Separate chat.** Yes, after slices 6 and 7 are merged. Do not combine this with slice 7.

## Order and parallel work

| Step | Slice | Coordinating chat | Separate chat | May run beside |
| --- | --- | --- | --- | --- |
| 1 | Dead sync leftovers (done) | Yes | Yes | Nothing that edits `chain.ts` |
| 2 | Lookup helpers (done) | Yes | Yes, after slice 1 | Slice 3 |
| 3 | Dialogs (done) | Yes | Yes | Slice 2, then slice 4 |
| 4 | Guest store and server routes (done) | Yes | Yes | Nothing that edits dialog files |
| 5 | Import and bring (done) | Yes | Yes, after slice 4 | Nothing that edits validation helpers |
| 6 | Form-of walk (done) | Yes | Yes, after slice 2 | Nothing that edits lookup files |
| 7 | Shell hooks (done) | Yes | No | Nothing |
| 8 | Old browser data (done, paths kept) | Yes | Yes, after slices 6 and 7 | Nothing that edits guest storage or lookup reopen |

Slices 1 to 8 are done. The old browser data paths stay in place, with tests and comments.
