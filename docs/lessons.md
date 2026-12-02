# Lessons

Drawn from the earlier reviews (`archive/offline-sync-v1`): correctness, security, React, style, and the later independent pass by Fable. *(Note: "The sync protocol" section below documents lessons learned while building the offline-first multi-device sync engine, which has since been archived on tag `archive/offline-sync-v1` in favor of direct server CRUD; see [description.md](description.md).)*

## Contents

- [The sync protocol](#the-sync-protocol)
  - [Name every outcome](#name-every-outcome)
  - [A deletion is a stored record](#a-deletion-is-a-stored-record)
  - [A refusal has a way forward](#a-refusal-has-a-way-forward)
  - [Capture the owner before the wait](#capture-the-owner-before-the-wait)
  - [One queue for account changes](#one-queue-for-account-changes)
  - [Make the write safe before the merge gets smarter](#make-the-write-safe-before-the-merge-gets-smarter)
- [Requests and limits](#requests-and-limits)
  - [Every request ends](#every-request-ends)
  - [Limit the shared work first](#limit-the-shared-work-first)
  - [The database enforces the limit](#the-database-enforces-the-limit)
  - [Count and order the same way on both sides](#count-and-order-the-same-way-on-both-sides)
  - [Ask the database for the summary, not the rows](#ask-the-database-for-the-summary-not-the-rows)
- [What the screen shows](#what-the-screen-shows)
  - [Store the chain that was shown](#store-the-chain-that-was-shown)
  - [Set the next paint before it happens](#set-the-next-paint-before-it-happens)
  - [After a wait, read the database](#after-a-wait-read-the-database)
  - [A draft is separate from the saved preference](#a-draft-is-separate-from-the-saved-preference)
  - [The note matches the outcome](#the-note-matches-the-outcome)
  - [Split the shell by what it owns](#split-the-shell-by-what-it-owns)
- [Boundaries](#boundaries)
  - [The session owns the row, and text stays text](#the-session-owns-the-row-and-text-stays-text)
  - [Say the security property on the response](#say-the-security-property-on-the-response)
  - [A destructive action needs a fresh session and a page that cannot be framed](#a-destructive-action-needs-a-fresh-session-and-a-page-that-cannot-be-framed)
  - [Drop credentials the app never reads](#drop-credentials-the-app-never-reads)
- [Left on purpose](#left-on-purpose)
- [Glossary](glossary.md)

## The sync protocol

### Name every outcome

A protocol can only handle a result it has a name for.

#### Context

[Sync](glossary.md#sync) copies texts, history, preferences, and deletions between this browser and the account. It started with two states for a row: never sent, or already on the server and never changed again.

#### Issue

Deletion, rename, clear, import, and the case “this insert lost to a row that already exists” were side effects around that pair. None of them had a result the protocol could name. Clearing the synced mark and inserting again left both sides marked as agreed while the titles differed.

#### Solution

A [tombstone](glossary.md#tombstone) is how a deletion travels. A [dirty](glossary.md#dirty) title is an edit of the title alone. When the client [pushes](glossary.md#push) an id that the server already holds, that push counts as acceptance only when the body matches. A different body is a conflict, and the local row is [parked](glossary.md#parked-row). Preferences carry the server time they were based on. A [pull](glossary.md#pull) applies the server preference only when the local record is clean.

When a signed-in user imports a file, the import replaces the account. If the file leaves out an id that the server has, the server writes a tombstone for that id. If a guest row uses an id that the account already has, and the body differs, the app saves that guest row under a new id, so the copy is kept.

#### Lesson

Every operation the user can perform needs a named result. If a side effect has no name, both sides can be marked as agreed while the rows still differ, and a later sync has nothing to repair.

### A deletion is a stored record

A deletion counts only when the server has stored a record of it.

#### Context

[Sync](glossary.md#sync) downloads the account in pages. A page can omit an id because the page ended, the download failed, or the other device never had the row. A create can already be in flight when the user deletes.

#### Issue

If the client read that omission as a deletion, the first short response would wipe the library. If the server never stores the deletion, a create that is already in flight can put the row back.

#### Solution

The server stores the [tombstone](glossary.md#tombstone) and refuses a later insert of that id. That includes a create that was already in flight. A [pull](glossary.md#pull) applies tombstones and leaves every other local row in place. If the download fails, creates and tombstones are still uploaded, so a failed pull of a large history cannot block a new text.

A [context sentence](glossary.md#context-sentence) is one row per language, [lemma](glossary.md#lemma), and sentence. It goes away when the last history row that used it is deleted. Deleting a text leaves history and contexts for that language. Those rows are shared by every text in the language, and the confirmation says so.

Each user has a cap on tombstones. Once the user is over the cap, the oldest tombstone is dropped, and that id can be inserted again. The cap is deliberate. Dropping the deletion that the user just made would be the worse failure. If the server refused a tombstone for an id that it has never stored, a create that arrives late could insert the row again.

#### Lesson

Treat a missing id as “not on this page,” and record a deletion as its own row. The cap drops the oldest tombstone. The server still accepts a tombstone for an id that it has never stored, because a late create would otherwise restore the row.

### A refusal has a way forward

If the client cannot act on a refusal, the row stays stuck.

#### Context

A [push](glossary.md#push) can come back rejected. The server may already hold the same [context sentence](glossary.md#context-sentence) under another id, the row may fail a size check, or a preference may be behind the server’s time. The client has to do something with that answer before the next [sync](glossary.md#sync).

#### Issue

If the handler did not classify a conflict, the row got stuck. Sometimes the server already had that context sentence under another id. The handler neither accepted the duplicate nor rejected it. The duplicate stayed unsynced, went out on every sync, and the sentence showed twice. If a [dirty](glossary.md#dirty) preference kept its old time, every later edit was rejected again, until the user cleared the browser data. A test that locks in “keep the old time” preserves a state that the user cannot leave.

#### Solution

The push returns the existing id. The client drops its duplicate and keeps that id.

If the server refuses a row, the row is [parked](glossary.md#parked-row): stored with the reason, and left out of later batches. Quota and length failures are the ones described as a size limit. Any other refusal is named for what it is, and it stays until the user deletes the row or retries. If a batch accepts nothing, the queue continues, so one bad row cannot sit at the front forever.

If the server rejects a dirty preference, the preference keeps its values and moves its remembered time up to the server’s time. The next push can then be accepted.

#### Lesson

Classify every refusal, store it with a reason, and skip it until the user deletes it or retries. Advance any clock the next attempt depends on. A state the user cannot leave is a bug, including when a test locks that state in.

### Capture the owner before the wait

Capture who owns a write before the wait, and apply the result only while that owner is still current.

#### Context

The guest database and the account database are different stores. The signed-in user can change while a request is in flight. Lookups, [pulls](glossary.md#pull), clicks, and deletions all cross that wait.

#### Issue

If the code read “which database” after an `await`, it used whoever was signed in at the end. A lookup that started signed in could finish in the guest database, and a pull could fill whichever database was current when it returned. The same gap showed up in three places. A click handler still treated the old session as current. A deletion wrote back the list that it had captured at the click. A ref still pointed at the previous text, because an [effect](glossary.md#effect) had not copied the new text yet.

#### Solution

The database, the user, and a request id are captured when the action starts. Writes use that database. A result is applied only while the [epoch](glossary.md#epoch) is still current, the same text is open, and this request is still the latest. Sign-out, cancel, clear, close account, and a real user change bump the epoch.

#### Lesson

Anything that can change during a wait is captured at the start and checked again before the result is applied. The epoch is that check. If the work holds an older epoch, the app drops its download and its upload.

### One queue for account changes

Account changes that run side by side overwrite each other.

#### Context

[Sync](glossary.md#sync), preference posts, deletions, the sign-in choice, import, sign-out, clear, and close account all change the account or the local copy of it. Several of them can be started while another is already running, including a sync that starts because the browser came online.

#### Issue

Work that ran beside the queue could finish out of order and overwrite the queue’s result. A preference post could finish out of order, and so could a deletion that came from another device. A clear could run before a [push](glossary.md#push) that was already built. Any of those put the rows back, or put the old language back.

#### Solution

Those actions run on one queue. When the browser comes online, that event does not start a sync while the sign-in dialog is open, or while a teardown is in progress. Sign-out flushes on the queue. If rows appeared during the flush, it tries once more. If the flush fails, or if [parked](glossary.md#parked-row) rows remain, the user stays signed in. Close account deletes the server user first and wipes this browser only after that succeeds. Clear data deletes the account rows in one database transaction. A failed response leaves the local database as it was.

#### Lesson

Every account mutation goes on that one queue. That includes a push that is already built, and a sync that would have started because the browser came online. If the flush fails, the session and the local rows stay. Close account wipes this browser only after the server user is gone.

### Make the write safe before the merge gets smarter

Write to the right store before the merge rules get smarter.

#### Context

The repairs to [sync](glossary.md#sync) depend on each other. One decides which database a result is written to. One decides what a short page means. One decides how large a dictionary response may be. If a later repair is made while an earlier hole is still open, the later repair copies the hole.

#### Issue

If a sync can still write to the wrong database, a [tombstone](glossary.md#tombstone) that it applies would copy the mistake into the guest store. If the app paged a download before tombstones existed, a short page would look like a mass deletion. A cap on how many dictionary fetches may wait does not help if each fetch can still follow a redirect and accept a huge body. One response can still exhaust memory.

#### Solution

First, write to the session that started the request. Then give the protocol names for its new outcomes. Then limit the work those outcomes perform.

#### Lesson

Order the repairs so a later rule cannot copy an earlier mistake. Destination first, then the named outcomes, then the bounds on the work those outcomes do. A bound on how many responses may be in flight still lets one response exhaust memory when the body itself is unbounded.

## Requests and limits

### Every request ends

A request that never returns never becomes an error the screen can show.

#### Context

The define request, each [sync](glossary.md#sync) page, each sync upload, and the account-data deletion are fetches. Sign-out waits on sync before it can show a result. The dictionary [token bucket](glossary.md#token-bucket) may delay a caller before it answers.

#### Issue

A `fetch` that never completed was not yet a failure. The lookup panel stayed on “Looking up…”. If sign-out was waiting on sync, it never reached its error note, because the function had not returned.

#### Solution

Those four fetches abort once, at a deadline. A timed-out page is not applied. Pages that already arrived stay, and local changes are still uploaded. The queue continues, so a sign-out flush can fail and the session can stay.

A background pull or push that times out, or cannot reach the server, waits a few seconds and is sent once more, unless the browser is offline. A second failure waits for the next sync. Import, account-data deletion, and the sign-out flush stay one attempt, and the screen says so. A definition stays one attempt: the panel shows the error and Try again. HTTP 429 is not retried. If a sync stops because it hit its round cap, the same action starts a limited number of further passes. Only a deadline abort is reported as a timeout. An abort that the caller requested is a different error.

The token bucket may wait a few seconds and then refuse. That wait is a single delay, measured from the call. It ends in a refusal.

#### Lesson

Put one deadline on every request. Keep the pages that arrived, upload local changes, and move the queue, so a sign-out flush can fail and the session can stay. A background sync may repeat one timed-out or unreachable request after a short pause. Leave import, deletion, sign-out, a definition, and HTTP 429 as one attempt. Report a timeout only for a deadline abort. The bucket’s wait is one delay from the call, and the answer at the end of it is a refusal.

### Limit the shared work first

Cap anonymous use of a shared resource before the expensive part runs.

#### Context

Some routes are anonymous and take something that the whole server shares: a database connection, a token from the rate limiter, or an upstream dictionary fetch. Signed-in [sync](glossary.md#sync) uses the same connection [pool](glossary.md#pool) and the same process.

#### Issue

The public database health check returned the driver error, including the host and the role name. It also checked out a connection from the pool, with no limit of its own. Enough of those calls could stall sync for everyone. A limit that begins after the token is taken, or after a body is parsed, does not limit that work.

#### Solution

The route is gone. Database reachability is left to migrations and to signed-in sync.

Dictionary and language routes reject an empty or over-long word before they take a token. The bucket admits only as many waiters as its burst. A further caller is refused immediately. If this process already holds the language list, serving it does not spend a token.

Upstream dictionary fetches use a fixed host, put the word in one encoded path segment, refuse redirects, and stop reading at a fixed size before they parse. A sync upload reads [tombstones](glossary.md#tombstone) only for the ids in that request. A body over the upload cap is refused before it is parsed.

An in-memory limiter is per [isolate](glossary.md#isolate). The dictionary proxy, sync, and the [Better Auth](glossary.md#better-auth) limiter each keep their counters in the process. That limits one isolate. A deployment that runs many isolates multiplies the allowance.

#### Lesson

Reject the cheap cases, then take the token or the connection, then read a fixed amount and parse that. An in-memory cap covers one isolate, so a deployment that runs many isolates multiplies the allowance.

### The database enforces the limit

If the database does not enforce a limit, the next write path can skip it.

#### Context

Texts, lookups, [context sentences](glossary.md#context-sentence), and [tombstones](glossary.md#tombstone) have caps. Two requests for the same user can try to insert at the same time. The browser enforces the text cap on its own store, and Postgres enforces the same numbers again.

#### Issue

A check followed by a separate write could interleave with the next check. Two inserts could both read the old total and both commit. If a limit lived only in application code, the next write path that left out the helper skipped it.

#### Solution

The text quota, and the caps on lookups, contexts, and tombstones, take an [advisory lock](glossary.md#advisory-lock) for that user and hold it until the transaction ends. Saving a text counts and inserts inside one [IndexedDB](glossary.md#indexeddb) transaction. A context is inserted on a unique index of language, [lemma](glossary.md#lemma), and sentence, so two overlapping lookups store one row.

Postgres constraints and triggers repeat those caps, and a constraint checks the shape of a lookup chain.

#### Lesson

Hold the check and the write in one transaction. Take a lock that the next insert for that user has to wait on. Repeat the numbers in constraints and triggers, so a write path that leaves out the helper still meets the limit. The unique index is what makes two overlapping lookups one context row.

### Count and order the same way on both sides

Both sides have to count, cut, and sort by the same rules.

#### Context

The browser and Postgres both enforce lengths, page breaks, the [sync](glossary.md#sync) cursor, and the text quota. The browser also folds case for [headwords](glossary.md#headword), highlighting, and [form-of](glossary.md#form-of) matches.

#### Issue

JavaScript’s string length counts [UTF-16](glossary.md#utf-16) units, and a cut between the two units of one character corrupts it. Trimming each sentence and then joining the trimmed spans dropped the gap between sentences at the page boundary. If the client advanced its cursor with a different [collation](glossary.md#collation) than the database’s, it treated the cursor as stuck, and every later [pull](glossary.md#pull) failed. The browser locale was the wrong case fold. In a Turkish locale, `I` lowercases to `ı`, so the same click requested a different headword and could fail to highlight.

#### Solution

Storage limits count Unicode [code points](glossary.md#code-point). Page length, the window for a [context sentence](glossary.md#context-sentence), and the “too long” error all count code points. A split stays on a boundary between code points. A page starts where the previous page ended, so the gap between sentences, including a blank line, stays on one of the two pages.

Sync pages are ordered with the byte-wise collation `"C"`. Ids are limited to an alphabet where that order matches JavaScript’s string comparison.

The text quota counts exact UTF-8 bytes on both sides: `utf8ByteLength` in the browser and `octet_length` in Postgres. Earlier, both sides multiplied Unicode code points by two. They agreed with each other, but a four-byte character (such as emoji or Gothic script) was charged two bytes, so a user could store up to twice the stated 20 MB limit. Measuring real UTF-8 bytes keeps both sides aligned and makes the “20 MB” label honest.

Headwords, highlighting, and form-of matches fold case in the language of the text.

#### Lesson

Share one count of code points. Cut on a boundary between code points. Start the next page where the previous page ended, so the gap between sentences survives the break. Sort with a collation that matches JavaScript for the ids that this app accepts. Otherwise the client treats a cursor that is still valid as if it were stuck. If a cap is stated in megabytes, measure real UTF-8 bytes on both sides rather than a rough character multiple. Fold case in the language of the text. In a Turkish locale the browser folds `I` to `ı`, and the click then asks for a different headword.

### Ask the database for the summary, not the rows

Do not fetch or decompress full text bodies when a summary or a header gives the answer.

#### Context

When a user saves or edits a passage, `POST /api/sync` checks whether the change fits inside the user’s 20 MiB quota, compares incoming rows with what the server already stores, and picks a unique id and title if a concurrent offline edit has to fork. Postgres also runs the `texts_enforce_user_quota` trigger on every insert and content-changing update.

#### Issue

When a push included even one text, the handler loaded every text row for that user — including the full `content` column — across the network into the server process. For a user near the 20 MiB cap, editing a single passage pulled the entire library from Neon just to sum its byte size in JavaScript and collect existing titles in case a fork happened.

Inside Postgres, the quota trigger had the same problem one layer lower. Because it summed `char_length`, Postgres had to fetch compressed passages from its TOAST storage, decompress them, and scan every byte to count characters — on every single insert or edit.

#### Solution

`POST /api/sync` now splits that work into three small pieces:

1. Ask Postgres for one integer: the user’s current total via `SUM(octet_length(...))`.
2. Fetch full rows only for the ids present in the incoming batch.
3. Load the rest of the user’s ids and titles — without `content` — only if an item actually hits the rare fork path.

The Postgres trigger switched from `char_length` to `octet_length`. Because Postgres stores each column’s uncompressed byte length in its row or TOAST header, `octet_length` reads that integer directly without fetching TOAST chunks, decompressing text, or scanning bytes.

#### Lesson

Let the database compute totals, fetch full rows only for the ids this request touches, and load metadata for rare paths lazily and without large columns. Inside Postgres, prefer operations that read length headers (such as `octet_length`) over operations that must decompress and scan every stored value (such as `char_length`).

## What the screen shows

### Store the chain that was shown

Store every dictionary page that the user was shown, in order.

#### Context

A lookup can open several dictionary pages: the clicked word, a [form-of](glossary.md#form-of) target, then the page where the lookup settles. History can open that same sequence later. A miss, a word typed into “Try another form,” and the Any language are part of the same history.

#### Issue

Storing only the final [lemma](glossary.md#lemma) meant that reopening could not rebuild those steps. A comparison between a form-of string and a page title failed on case or punctuation. If a miss was stored in a cache that is allowed to keep it, the miss came back later as if it were the answer.

#### Solution

The history row stores the page titles that were opened, in order, and reopen fetches that chain. When automatic following stops at the depth cap and one further target remains, that target stays a link. The stored lemma is the last page that was opened.

Misses stay out of the [session cache](glossary.md#session-cache). The define route sends [`Cache-Control: no-store`](glossary.md#cache-control) for an empty result and for a timeout. Try again, a click on a not-found history row, and submitting the word again all fetch again. A hit updates that same history row. A repeated miss from history does not add another row. A new click in the text still does. A hit is stored under the page title and under the [headword](glossary.md#headword) that was requested, so the next lookup of the clicked word finds it.

“Try another form” records, shows, and highlights the word that was submitted. If a follow-up link fails, the entries already on screen stay, and the error is shown on the link.

Any (`?`) is its own language key. It folds case with the [root locale](glossary.md#root-locale). A marked spelling is requested as written, and the unmarked spelling is requested only if that misses. Eth is rewritten to thorn only when Old English is selected. History for Any stays separate from Latin.

#### Lesson

Persist the titles that were opened, in order, and treat the last of them as the lemma. Leave a miss out of the session cache and mark the empty response `no-store`. Then Try again, a not-found history row, and typing the word again all fetch again. Keep Any as its own language, with the root locale’s case fold and with a history separate from Latin.

### Set the next paint before it happens

Set what the next frame must show while that frame is still being built.

#### Context

An [effect](glossary.md#effect) runs after the browser has [painted](glossary.md#paint). Several things have to be right on the frame that the user sees: the open definition, the reader’s page, the refs that the next event will read, a draft copied from a prop, and a menu’s position.

#### Issue

Clearing the open definition in an effect left the previous word beside the new text for a frame. The code that handled a response in that gap still read the old id. An effect that reset the page ran too late. Another update had already pulled the page back from “past the end,” and the new text opened on the wrong page. Copying a prop into state in an effect showed the previous draft until the effect ran. If the menu was measured in an effect, it painted at the top-left corner and then moved.

#### Solution

The clear happens during render, when the open text changes. The reader also returns to the first page in that render.

The refs that the next event will read are updated in [`useLayoutEffect`](glossary.md#uselayouteffect), which runs before paint. Those refs are which text is open, whether the paste form is open, and the handler for other tabs. The lint rule rejects writing those refs during render.

The search field remounts when the value that sets its `key` changes. Typing does not change that key.

The text switcher is a [popover](glossary.md#popover), anchored to its trigger. Where CSS anchor positioning exists, the menu flips at the edge of the viewport. Where it does not, the position is taken from the trigger before paint. The control is a list of buttons, so that is what it exposes. A menu role would promise arrow-key behavior that the list does not implement.

#### Lesson

Put a visible change in the render that needs it, so the frame that the user sees is already the next state. Update refs in `useLayoutEffect`, before paint, and keep the lint rule that rejects writing them during render. Remount a field when the value that keys it changes, and leave that key alone while the user types, so keystrokes do not remount the field. Anchor the menu to its trigger. Measure before paint where CSS cannot anchor it. Expose the control as the list of buttons it is.

### After a wait, read the database

After a wait, read the database again before writing the list back.

#### Context

The on-screen lists are a cache of [IndexedDB](glossary.md#indexeddb). Another tab can replace the database while this tab still shows the old rows. A deletion takes long enough for rows to arrive or for the reader to move on.

#### Issue

A write made from that stale list was a real write. If the app deleted a text and then stored the list that it had captured at the click, it dropped rows that had arrived during the wait.

#### Solution

After a [sync](glossary.md#sync), an import, a save, a deletion, or a clear, the other tab reloads. A signal from this tab, or for a different database, is ignored. When the open text is gone, the reader stops offering it.

The follow-up reads the database that the deletion used. If the reader has moved to another text, that choice stays. If the deleted row is still present, it stays on screen. If nothing remains, the paste form opens.

#### Lesson

Treat the on-screen list as a cache. After a local change, reload the other tab, and ignore a signal from this tab or for a different database. After this tab’s own wait, read the database that the write used. Keep a newer open text, keep a row that is still present, and open the paste form only when nothing remains.

### A draft is separate from the saved preference

A value typed in a form is not yet the saved preference.

#### Context

The paste form has its own language, held as form state. The saved preference is one [localStorage](glossary.md#localstorage) record for the whole origin, with a [dirty](glossary.md#dirty) flag and the server time that was last accepted. [Sync](glossary.md#sync), the language search, cancel sign-in, clear data, close account, and sign out all read or write that record.

#### Issue

Using the form language as the saved preference turned a keystroke into an account write. One character that happened to match a single language name did the same. Clear data, or a close account that succeeded, left the old slot in place, and the next sync recreated the previous row. Edits that the user made while the sign-in dialog was open became the preference, because cancel put nothing back.

#### Solution

Sync may update highlighting. It updates the draft language only when the form is closed. A single match in the language search highlights that row and does not write the preference.

Cancel sign-in puts back the snapshot of the preference that was taken when the dialog opened. Clear data resets the slot, and so does a close account that succeeds. The slot returns to Any and highlighting on, clean, with no server time, so the next sync does not recreate the previous row. On sign out, the slot stays, so the guest session keeps its language.

#### Lesson

Keep the draft in the form. Write the preference from an explicit save, and let a one-character search match highlight a row. On cancel, restore the snapshot from when the dialog opened. On clear, and on a close that succeeds, reset the slot to Any and highlighting on, clean, with no server time, so the next sync does not recreate the row. On sign out, leave the slot, because the guest session still uses that language.

### The note matches the outcome

A status note may claim only an outcome that the operation has already reached.

#### Context

Import, clear data, and sign-out each end by telling the user what happened to this device and to copies on other devices. The sentence is easy to write for the path where everything succeeded.

#### Issue

When a [sync](glossary.md#sync) hid its failure, the success sentence that followed claimed a replacement that had not finished. That claim could hide a quota warning. A Clear data note that said other devices drop their copies would have been false. Clearing the account also clears [tombstones](glossary.md#tombstone), so other devices are not told to drop the copies that they already hold. Wiping the database on the way out of sign-out would have made the note on a [parked](glossary.md#parked-row) row false. If a flush failed and the app still signed the user out, the note would have been false in the same way.

#### Solution

The import note says the account was replaced only when the upload finished with no parked row and no failed download.

Clear data says copies already on other devices stay there. A [pull](glossary.md#pull) adds rows. It removes a local row when a tombstone names it.

While parked rows remain, sign-out does not sign the user out. The note on a parked row says it stays on this device until the user deletes it or retries. If the flush fails, the session and the local rows stay, which is what makes that sentence true.

#### Lesson

Word the note from the outcome you can prove. Replacement requires an upload that finished with no parked row and no failed download. Copies on other devices stay because Clear data removes tombstones, and a pull removes a local row only when a tombstone names it. The session stays while parked rows remain or the flush fails, so the note that those rows stay on this device stays true.

### Split the shell by what it owns

Split a shell by the jobs that it owns. If a decision needs no I/O, test that decision on its own.

#### Context

The reader is the shell on the page. Library, lookup, and account are different jobs inside it. Some decisions never touch the network or the database. What Enter does in the language field is one. How an import note is worded is another.

#### Issue

The reader was one component of about two thousand lines, so library, lookup, and account were one pile of closures. The import note could not be checked against the outcome that it claimed, unless that whole pile ran.

#### Solution

Those are three hooks, and the shell composes them. A decision with no network or database is a pure function with a test.

#### Lesson

Give library, lookup, and account a hook each, and let the shell compose them. Move the note’s wording, and anything else with no I/O, into a pure function, so a test can check the sentence against the outcome that it claims.

## Boundaries

### The session owns the row, and text stays text

The session picks the user, and text from outside the app is shown as text.

#### Context

Account queries return one user’s rows. The client also sends ids, which name a text or a history row inside that account. Dictionary fields, titles, and names arrive from outside the app, and the reader shows links out to other sites.

#### Issue

If a user id were taken from the request body, the query would select another user’s rows. If a request value were spliced into the one raw SQL fragment, it would inject SQL. If dictionary text were rendered as HTML, the browser would run it as HTML.

#### Solution

Account queries take the user id from the session. An id that the client sends is only a key inside that user’s rows. SQL is built with [Drizzle](glossary.md#drizzle) parameters. The one raw fragment splices numeric constants from config into check constraints.

Dictionary fields, titles, and names are React text nodes. External links in the reader are fixed `https` URLs.

#### Lesson

Bind every account query to the session user, and treat a client id as a key inside those rows. Pass request values as Drizzle parameters. The raw fragment is for numeric constants from config, spliced into check constraints. Put dictionary fields, titles, and names in text nodes, and keep external links on fixed `https` URLs.

### Say the security property on the response

A security property has to be written on the response, because a framework default can change.

#### Context

[Sync](glossary.md#sync)’s body is the user’s library. A dictionary hit is a public entry, and the word is in the URL. Account routes change state. The session cookie’s attributes, and the auth URL, decide where that cookie is sent. The database connection string names a TLS mode, and a caller can set that mode to off.

#### Issue

If a property depends on a framework default, it disappears when the default changes. It also disappears when a later edit removes the call that the framework was reacting to. Sync’s body stays uncached in current Next.js because the handler reads request headers. That is the default, and it is the whole of the guarantee if the handler sets nothing itself. A JSON-shaped body can arrive as `text/plain`, so the content type does not force a browser preflight. An `http` auth URL would mark the session cookie as sendable on plain HTTP. A connection string that sets TLS to off would turn verification off if the app obeyed the string.

#### Solution

The handler sets [`Cache-Control: private, no-store`](glossary.md#cache-control) itself. Successful dictionary hits stay publicly cacheable. They are dictionary entries. The word is in the URL, so logs and a shared cache show which words were looked up. The passage is not in that request.

A cross-site mutation does not go through, because the session cookie’s [SameSite](glossary.md#samesite) value is `Lax`. If the [`Origin`](glossary.md#origin) header is present, and it is neither this request’s URL nor the configured auth URL, the account routes reject the request. The Origin check is the one that remains if the cookie is ever marked `SameSite=None`.

The database connection’s TLS mode is rewritten to full certificate verification on every URL, including a URL that says to turn TLS off. In production the process refuses to boot unless the auth URL is `https`. [HSTS](glossary.md#hsts) is sent only in production, so a development server on localhost is not pinned to HTTPS.

#### Lesson

Set `Cache-Control` on the handler that returns the library. Leave dictionary hits publicly cacheable, with the word in the URL and the passage out of that request. Keep `SameSite=Lax`, and keep the Origin check so a later `SameSite=None` still has this check. Rewrite every database URL to full certificate verification. In production, refuse to boot on an `http` auth URL and send HSTS. Leave HSTS off in development so localhost stays on HTTP.

### A destructive action needs a fresh session and a page that cannot be framed

Deleting the account needs a recent sign-in, on a page that no other site can frame.

#### Context

Close account deletes the user. There is no password provider, so the action has no password to ask for. Clear data deletes every text, history row, [context sentence](glossary.md#context-sentence), preference, and [tombstone](glossary.md#tombstone). Both are buttons on the page. A session cookie can last far longer than the sign-in that created it.

#### Issue

A stolen long-lived cookie was enough for someone to press either button. Another site could frame the page and [clickjack](glossary.md#clickjacking) those buttons, so a click that the user meant for the other site landed here.

#### Solution

Both require a [fresh session](glossary.md#fresh-session): the sign-in is younger than ten minutes.

Every response forbids framing (`frame-ancestors 'none'` and `X-Frame-Options: DENY`), sets [nosniff](glossary.md#nosniff), a referrer policy, and a permissions policy. See [CSP](glossary.md#csp). Document responses also send a script policy that uses a [nonce](glossary.md#nonce). The home page is rendered for the request so the nonce can be set on that response.

#### Lesson

Require a sign-in younger than ten minutes for close account and for clear data. A long-lived cookie is otherwise enough, and there is no password to ask for. Forbid framing on every response, and send nosniff, the referrer policy, and the permissions policy with it. Render the home page for the request so the nonce exists on that response.

### Drop credentials the app never reads

A credential that the app never reads does not belong in the database.

#### Context

GitHub and Google hand back access, refresh, and id tokens at sign-in. The app signs the user in and then serves texts and definitions. Public routes can also fail inside the database driver, and that failure has a body.

#### Issue

Nothing in the app read the tokens, and a GitHub token in particular lasts until someone revokes it. Anyone who could query the table, through a backup or a leaked connection string, would have held a token that can read the user’s profile and email. Disk encryption does not change that. On a public route, the driver’s own text named the database host and the role.

#### Solution

The tokens are stored as null, including on rows that already existed. A later feature that needs a provider token can encrypt one at that point.

A failure on a public route returns a fixed message.

#### Lesson

Store null for provider tokens that the app does not use. Do this on new rows and on rows already stored. A backup or a leaked connection string then has nothing to replay. Return a fixed message when a public route fails, so the driver’s text stays off the response. Encrypt a provider token later, if a feature starts reading one.

## Left on purpose

A decision not to act is still a decision. Write it where the next reviewer will see it.

#### Context

Each review kept its issues list as it was written. A decision to keep a behavior for now was recorded in that review’s plan and progress note.

#### Issue

The issues list still reads as open work. If a later pass starts from that list and does not find the decision, it reopens the behavior and treats it as unfinished.

#### Lesson

Write the decision and the reason in a shared "Left on purpose" or outstanding-issues section ([outstanding-issues.md](outstanding-issues.md)). Under the issue, leave a note that states the decision and links there. A note that exists only in the plan that produced it is the note that gets missed.
