# Lessons

Drawn from the reviews under `docs/reviews`: correctness, security, React, style, and the later independent pass. The same kind of mistake often showed up in more than one place. Each point below is that kind, with the instances folded together. A linked term is defined in the [glossary](#glossary).

## Contents

- [The sync protocol](#the-sync-protocol)
  - [Name every outcome](#name-every-outcome)
  - [A delete is a stored record](#a-delete-is-a-stored-record)
  - [A refusal has a way forward](#a-refusal-has-a-way-forward)
  - [Capture the owner before the wait](#capture-the-owner-before-the-wait)
  - [One queue for account changes](#one-queue-for-account-changes)
  - [Make the write safe before the merge gets smarter](#make-the-write-safe-before-the-merge-gets-smarter)
- [Requests and limits](#requests-and-limits)
  - [Every request ends](#every-request-ends)
  - [Bound the shared work first](#bound-the-shared-work-first)
  - [The database enforces the limit](#the-database-enforces-the-limit)
  - [Count and order the same way on both sides](#count-and-order-the-same-way-on-both-sides)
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
- [Glossary](#glossary)

## The sync protocol

### Name every outcome

[Sync](#sync) started with two states for a row: never sent, or already on the server and never changed again. Delete, rename, clear, import, and “this insert lost to a row that already exists” were side effects around that pair. Each of those needs a result the protocol can name.

A [tombstone](#tombstone) is how a delete travels. A [dirty](#dirty) title is an edit of the title alone. Clearing the synced mark and inserting again left both sides marked agreed while the titles differed. A [push](#push) of an id the server already holds is acceptance only when the body matches. A different body is a conflict, and the local row is [parked](#parked-row). Preferences carry the server time they were based on. A [pull](#pull) applies the server preference only when the local record is clean.

Signed-in import replaces the account: server ids the file does not keep are tombstoned. A guest row whose id already exists with a different body is saved under a new id, so that copy is kept.

### A delete is a stored record

A page of results can omit an id because the page ended, the download failed, or the other device never had the row. Reading that omission as a delete would wipe a library the first time a response came back short.

The server stores the tombstone and refuses a later insert of that id, including a create that was already in flight when the user hit delete. A pull applies tombstones and leaves every other local row in place. If the download fails, creates and tombstones are still uploaded, so a large history cannot wedge a new text behind a failed pull.

A context sentence is one row per language, [lemma](#lemma), and sentence. It goes away when the last history row that used it is deleted. Deleting a text leaves history and contexts for that language; they are shared by every text in the language, and the confirmation says so.

Tombstones have a per-user cap. Past it, the oldest tombstone is dropped and that id can be inserted again. The cap is deliberate. Dropping the delete the user just made would be the worse failure, and refusing a tombstone for an id the server has never stored would let a late create put the row back.

### A refusal has a way forward

A conflict the handler does not classify becomes a stuck row. A context sentence the server already had under another id was neither accepted nor rejected, so the loser stayed unsynced, was sent on every sync, and the sentence showed twice. The push now returns the existing id. The client drops its duplicate and keeps that id.

A row the server refuses is stored with the reason and left out of later batches. Quota and length failures are the ones described as a size limit. Any other refusal is named for what it is, and it stays until the user deletes the row or retries. A batch that accepts nothing moves on, so one bad row cannot occupy the front of the queue forever.

A dirty preference the server rejects keeps its values and moves its remembered time up to the server’s, so the next push can land. Keeping the old time means every later edit on that device is rejected too, until browser data is cleared. A test that freezes “keep the old time” freezes a state with no exit.

### Capture the owner before the wait

The guest database and the account database are different stores, and the signed-in user can change while a request is in flight. Reading “which database” after an `await` follows whoever is signed in now. A lookup that started signed in can finish in the guest database, and a pull can fill whichever database is current when it returns.

The database, the user, and a request id are captured when the action starts. Writes use that database. A result is applied only while the [epoch](#epoch) is still current, the same text is open, and this request is still the latest. Logout, cancel, clear, close account, and a real user change bump the epoch. The same gap shows up as a click handler that still believes the old session, a delete that writes back the list from the moment of the click, and a ref that still names the previous text because an [effect](#effect) has not copied it yet.

### One queue for account changes

Sync, preference posts, deletes, the login choice, import, logout, clear, and close account run on one queue. Work left beside that queue races it. A preference post or a remote delete that finished out of order, or a clear that did not wait for a push already built, put the rows or the old language back.

Coming online does not start a sync while the login dialog is open or while a teardown is in progress. Logout flushes on the queue, tries once more if rows appeared during the flush, and stays signed in when the flush fails or parked rows remain. Close account deletes the server user first and wipes this browser only after that succeeds. Clear data deletes the account rows in one database transaction. A failed response leaves the local database as it was.

### Make the write safe before the merge gets smarter

The repairs depend on each other. A tombstone applied by a sync that can still land in the wrong database copies the mistake into the guest store. Paging a download before tombstones exist makes a short page look like a mass delete. Capping how many dictionary fetches may wait, before each fetch refuses a redirect and a huge body, still lets one response exhaust memory. Pin the write to the session that started it, then teach the protocol its new outcomes, then bound the work those outcomes perform.

## Requests and limits

### Every request ends

A `fetch` that never completes is not yet a failure. The lookup panel stays on “Looking up…”, and a logout that is waiting on sync never reaches its error note, because the function has not returned. Define, each sync page, each sync upload, and the account-data delete abort once, at a deadline. A timed-out page is not applied. Pages that already arrived stay, and local changes are still uploaded. The queue moves on, so a logout flush fails and the session stays.

Each user action gets one attempt. A sync that stops because it hit its round cap starts a bounded number of further passes inside that same action, including logout. A request that hit its deadline is not sent again until the user retries or a later action syncs. Only a deadline abort is reported as a timeout. An abort the caller requested is a different error.

The dictionary [token bucket](#token-bucket) may wait a few seconds and then refuse. That wait is a single delay, measured from the call. It is a refusal path, and it is not a retry loop.

### Bound the shared work first

Anything anonymous that takes a shared resource needs a limit before the expensive part. The public database health check returned the driver error, including the host and the role name, and it checked out a connection from the [pool](#pool) with no limit of its own. Enough of those calls could stall sync for everyone. The route is gone. Database reachability stays a property of migrations and of signed-in sync.

Dictionary and language routes reject an empty or over-long word before they take a token. The bucket admits only as many waiters as its burst. The next caller is refused immediately. A language list this process already holds does not spend a token.

Upstream dictionary fetches use a fixed host, put the word in one encoded path segment, refuse redirects, and stop reading at a fixed size before they parse. A sync upload reads tombstones only for the ids in that request, and a body over the upload cap is refused before it is parsed.

An in-memory limiter is per [isolate](#isolate). The dictionary proxy, sync, and the [Better Auth](#better-auth) limiter each keep their counters in the process. That bounds one copy of the server. A deployment running many copies multiplies the allowance.

### The database enforces the limit

A check followed by a write races the next check. Two inserts can both read the old total and both commit. The text quota and the lookup, context, and tombstone caps take a per-user [advisory lock](#advisory-lock) and hold it until the transaction ends. Saving a text counts and inserts inside one [IndexedDB](#indexeddb) transaction. A context is inserted on a unique index of language, lemma, and sentence, so two overlapping lookups store one row.

The same numbers live in Postgres constraints and triggers, including the shape of a lookup chain. A limit that exists only in application code is skipped by the next write path that forgets to call it.

### Count and order the same way on both sides

Storage limits count [Unicode code points](#code-point). JavaScript’s string length counts [UTF-16](#utf-16) units, and a cut between the two units of one character corrupts it. Page length, the context-sentence window, and the “too long” error all count code points, and a split stays on a code-point boundary. A page starts where the previous page ended, so the gap between sentences, including a blank line, stays on one of the two pages. Trimming each sentence and then joining the trimmed spans dropped that gap at the page boundary.

Sync pages are ordered with the byte-wise collation `"C"`, and ids are limited to an alphabet where that order matches JavaScript’s string comparison. A client that advances its cursor with a different [collation](#collation) than the database decides the cursor is stuck, and every later pull fails.

The text quota uses one formula on both sides: code points times two. The two sides therefore agree. A character that occupies four bytes is still counted as two, so the figure is a shared estimate of size, and a passage heavy with emoji can sit under the cap while weighing more than the name “20 MB” suggests.

Headwords, highlighting, and form-of matches fold case in the text’s language. The browser locale is the wrong fold. In a Turkish locale, `I` lowercases to `ı`, so the same click requests a different [headword](#headword) and can fail to highlight.

## What the screen shows

### Store the chain that was shown

A lookup can walk several dictionary pages: the clicked word, a [form-of](#form-of) target, then the page that settles. Storing only the final lemma means reopen cannot rebuild those steps, and a comparison between a form-of string and a page title fails on case or punctuation. The history row stores the page titles that were opened, in order, and reopen fetches that chain. When automatic following stops at the depth cap and one further target remains, that target stays a link. The stored lemma is the last page opened.

A miss is an empty result, and it is cached as one if the caches are allowed to keep it. Misses stay out of the [session cache](#session-cache). The define route sends [`Cache-Control: no-store`](#cache-control) for an empty result and for a timeout. Try again, a click on a not-found history row, and submitting the word again all refetch. A hit updates that same history row. A repeated miss from history does not add another row. A new click in the text still does. A hit is stored under the page title and under the headword that was requested, so the next lookup of the clicked word finds it.

“Try another form” records, shows, and highlights the word that was submitted. A follow-up link that fails leaves the entries already on screen and shows the error on the link.

Any (`?`) is its own language key. It folds case with the root locale and skips the spelling rewrites used for a chosen language. A word that resolves in Latin can miss under Any, and that history is separate from Latin’s.

### Set the next paint before it happens

An effect runs after the browser has [painted](#paint). Clearing the open definition there leaves the previous word beside the new text for a frame, and a response in that gap still sees the old id. The clear happens during render, when the open text changes. The reader also returns to the first page in that render. An effect that reset the page lost to another update that clamped “page past the end,” and the new text opened on the wrong page.

Refs the next event will read — which text is open, whether the paste form is open, the handler for other tabs — update in [`useLayoutEffect`](#uselayouteffect), which runs before paint. The lint rule rejects writing those refs during render.

Copying a prop into state in an effect shows the previous draft until the effect runs. The search field remounts when its seed changes, via `key` on the field, and typing leaves that key alone.

Measuring a menu in an effect paints it at the top-left corner, then moves it. The text switcher is a [popover](#popover) anchored to its trigger. Where CSS anchor positioning exists, the menu flips at the edge of the viewport. Where it does not, the position is taken from the trigger before paint. The control is a list of buttons, so that is what it exposes. A menu role would promise arrow-key behavior the list does not implement.

### After a wait, read the database

The lists on screen are a cache of IndexedDB. Another tab can replace the database while this tab still shows the old rows, and a write made from that stale list is a real write. After a sync, import, save, delete, or clear, the other tab reloads. A signal from this tab, or for a different database, is ignored. When the open text is gone, the reader stops offering it.

Deleting a text and then storing the list captured at the click drops rows that arrived during the wait. The follow-up reads the database that delete used. If the reader has moved to another text, that choice stays. If the deleted row is still present, it stays on screen. If nothing remains, the paste form opens.

### A draft is separate from the saved preference

The paste form’s language is form state. The saved preference is one [localStorage](#localstorage) record for the whole origin, with a dirty flag and the server time last accepted. Sync may update highlighting. It updates the draft language only while the form is closed. A single match in the language search highlights that row and does not write the preference. One character that happens to match a single language name is not an account write.

Cancel sign-in puts back the preference snapshot taken when the dialog opened. Clear data, and a close account that succeeds, reset the slot to Any and highlighting on, clean, with no server time, so the next sync does not recreate the previous row. Log out leaves the slot, so the guest session keeps its language.

### The note matches the outcome

The import note says the account was replaced when the upload finished with no parked row and no failed download. A sync that swallows its failure, followed by a success sentence, claims a replacement that has not finished and can hide a quota warning.

Clear data says copies already on other devices stay there. A pull adds rows. It removes a local row when a tombstone names it. Clearing the account also clears tombstones, so other devices are not told to drop the copies they already hold.

Logout stays signed in while parked rows remain. The note on a parked row says it stays on this device until the user deletes it or retries. Wiping the database on the way out would make that sentence false. A flush that fails keeps the session and the local rows for the same reason.

### Split the shell by what it owns

The reader lived in one component of a couple of thousand lines, so library, lookup, and account were one pile of closures. Those are three hooks, and the shell composes them. A decision with no network or database — what Enter does in the language field, how an import note is worded — is a pure function with a test. That is what makes the note checkable against the outcome it claims.

## Boundaries

### The session owns the row, and text stays text

Account queries take the user id from the session. They do not take it from the request body. An id the client sends is only a key inside that user’s rows. SQL is built with [Drizzle](#drizzle) parameters. The one raw fragment splices numeric constants from config into check constraints. A request value passed through that fragment would be injected SQL.

Dictionary fields, titles, and names are React text nodes. External links in the reader are fixed `https` URLs.

### Say the security property on the response

A property that rides on a framework default disappears when the default changes, or when a later edit drops the call the framework was noticing.

Sync’s body is the user’s library. It stays uncached in current Next.js because the handler reads request headers. The handler also sets `Cache-Control: private, no-store` itself. Successful dictionary hits stay publicly cacheable. They are dictionary entries. The word is in the URL, so logs and a shared cache show which words were looked up. The passage is not in that request.

A cross-site mutation is withheld by the session cookie’s [SameSite](#samesite) value of `Lax`. The account routes also reject a present [Origin](#origin) that is neither this request’s URL nor the configured auth URL. A JSON-shaped body can arrive as `text/plain`, so the content type is not what forces a browser preflight. SameSite is one control. The Origin check is the one that remains if the cookie is ever marked `SameSite=None`.

The database connection’s TLS mode is rewritten to full certificate verification on every URL, including one that asks for TLS off. In production the process refuses to boot unless the auth URL is `https`. An `http` base URL would mark the session cookie as sendable on plain HTTP. [HSTS](#hsts) is sent only in production, so a development server on localhost is not pinned to HTTPS.

### A destructive action needs a fresh session and a page that cannot be framed

Close account deletes the user with no password, because there is no password provider. Clear data deletes every text, history row, context, preference, and tombstone. Both require a [fresh session](#fresh-session): the login is younger than ten minutes. A stolen long-lived cookie is not enough for either.

Every response forbids framing (`frame-ancestors 'none'` and `X-Frame-Options: DENY`), sets nosniff, a referrer policy, and a permissions policy. See [CSP](#csp). That is what stops another site from [clickjacking](#clickjacking) those buttons. Document responses also send a [nonce](#nonce) script policy. The home page is rendered for the request so the nonce can be set on that response.

### Drop credentials the app never reads

GitHub and Google hand back access, refresh, and id tokens at login. Nothing in the app reads them, and a GitHub token in particular lasts until someone revokes it. They are stored as null, including on rows that already existed. Anyone who can query the table — a backup, a leaked connection string — would otherwise hold a token that can read the user’s profile and email. Disk encryption does not change that. A later feature that needs a provider token can encrypt one then.

The same habit covers error bodies. A failure on a public route returns a fixed message. The driver’s own text names the database host and the role.

## Left on purpose

The reviews named these, and the plans kept them. They are easy to reopen as if they were unfinished bugs.

- Two devices that are both open learn about each other on the next sync. Tabs in this browser reload after a local change.
- Highlighting marks the clicked surface.
- Definitions stay in this browser.
- A text body is written once. Titles can change. A stored miss can become a hit on the same history row. A different body for an existing id is a conflict and is parked.
- Removing a text leaves history and contexts for that language.
- Past the tombstone cap, the oldest tombstone is dropped and that id can be created again.
- Rate limits on sync, define, languages, and the auth endpoints are per isolate.
- The “20 MB” text cap is the shared code-point estimate above.
- A timed-out request is not retried by itself. The token-bucket wait ends in a refusal.
- The React compiler stays off. Typing in the paste form already feels instant, so the shell has no manual memoization wrapped around it.
- The database stays off the public internet as a deploy setting. There is no public URL whose job is to run a query.

## Glossary

### Advisory lock

A Postgres lock taken under a number the application chooses, held until the transaction ends. A second insert for the same user cannot pass the quota check while the first transaction holds the lock.

### Better Auth

The library that signs the user in with GitHub or Google and sets the session cookie.

### Cache-Control

The response header that tells browsers and shared caches whether to store the body. `private, no-store` means the user’s library must not be stored. `no-store` on an empty define means a miss must not be served again as if it were the answer.

### Clickjacking

A click meant for someone else’s page landing on a button in this app, usually because the app was shown in a transparent frame. A framing policy is what prevents it. See [CSP](#csp).

### Code point

One Unicode character, matching `char_length` in Postgres. A letter is one. Many emoji are one code point and two units in JavaScript’s string length. See [UTF-16](#utf-16).

### Collation

The rule a database uses to sort text. JavaScript’s ordinary string comparison and Postgres can disagree once characters fall outside ASCII. Sync uses the byte-wise collation `"C"`, which agrees with JavaScript for the ids this app accepts.

### CSP

Content-Security-Policy. A response header telling the browser what it may load and which sites may embed the page. `frame-ancestors 'none'` means this page may not be put in a frame.

### Dirty

A preference or a title edited locally since the server last accepted it. A pull leaves a dirty record alone, so an older download cannot overwrite the edit and then get pushed back.

### Drizzle

The library that builds this app’s SQL. Values from the request are parameters, passed beside the query text.

### Effect

A function React runs after the browser has painted the update. The right place for a subscription such as “the browser came online.” Late for anything the frame just painted had to already show. See [paint](#paint) and [useLayoutEffect](#uselayouteffect).

### Epoch

A counter bumped when the signed-in user changes, or when logout, cancel, clear, or close account starts. Work that captured an older epoch does not apply its download or its upload.

### Form-of

A Wiktionary link from an inflected word to the entry it belongs to, such as from “ran” toward “run.” A lookup follows a single link like that automatically, up to a fixed depth.

### Fresh session

A login younger than ten minutes. Close account and clear data both require one.

### Headword

The dictionary form sent to Wiktionary for a click or a search. It can differ from the page title Wiktionary answers with.

### HSTS

HTTP Strict-Transport-Security. A response header that tells the browser to keep using HTTPS for this host. Sent only in production, so a development server on localhost is not forced onto HTTPS.

### IndexedDB

The database in the browser. Guest rows live in one database, and each account’s rows live in another. The app talks to it through Dexie.

### Isolate

One running copy of the server. On a serverless host each copy has its own memory, so a counter kept in a variable does not add up across copies.

### Lemma

The dictionary page a lookup settled on. The word the user clicked may be an inflected form of that page.

### localStorage

One small store for the whole origin, shared by every account that uses this browser. Preferences live in a single key here.

### Nonce

A one-time value on a document response. The script policy allows a script that carries the same value. The home page is built for that request so the value exists; a page built ahead of time would not have it.

### Origin

The scheme, host, and port a request claims to come from, such as `https://example.com`. Account changes reject an Origin header that is present and is neither this request’s own URL nor the configured auth URL. A request with no Origin header is allowed.

### Paint

The moment the browser shows a frame. An update made in an [effect](#effect) appears on a later frame. An update made while rendering is in the frame about to be shown.

### Parked row

A local row the server refused for a reason the app will not keep resending on its own. Later batches skip it until the user deletes it or asks to try again. Sign-out will not discard it on the way out.

### Pool

The handful of database connections one server process is allowed to hold. A public route that takes one and keeps it leaves sync and account routes waiting.

### Popover

An HTML element the browser itself shows, places against a trigger, and dismisses. The text list uses one, so the first frame is already next to the button that opened it.

### Pull

The download half of [sync](#sync). The server sends a page of this user’s rows, and the client asks for the next page until texts, history, contexts, and tombstones have each finished.

### Push

The upload half of sync. This device sends new rows, title edits, lookup updates, and tombstones.

### SameSite

A cookie attribute that decides when the browser attaches the cookie to a request from another site. `Lax` withholds the session cookie on a cross-site form post. `None` would send it, which is why those routes also check [Origin](#origin).

### Session cache

The in-memory map of define results for this page load. Separate from the IndexedDB copy of definitions, and separate from any HTTP cache. Misses are left out of it.

### Sync

Copying texts, lookup history, context sentences, preferences, and tombstones between this browser and the account. See [pull](#pull) and [push](#push).

### Token bucket

A limiter with a small stock of permits that refills over time, plus a burst for a short crowd. Callers beyond the burst are refused at once.

### Tombstone

A row recording that an id was deleted. Later syncs refuse to create that id. An id missing from one response is not treated as deleted; only a tombstone is.

### useLayoutEffect

A React hook that runs after the document updates and before the browser paints. Used for values the next click or message will read, and for placing a menu in browsers that cannot anchor it with CSS.

### UTF-16

The encoding JavaScript uses for `string.length` and for slicing by index. Most letters are one unit. A character outside the basic multilingual plane, including many emoji, is a surrogate pair: two units, one [code point](#code-point). Slicing between the two units leaves a broken character.
