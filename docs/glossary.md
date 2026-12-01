# Glossary

Terms in the [lessons](lessons.md) and the [description](description.md), in the sense this app uses.

### Account epoch

A per-user generation counter (`account_epoch` in `account_sync`) bumped on the server whenever Clear Account Data or a signed-in Import replaces the account. When another browser sees a newer `accountEpoch` during a [pull](#pull), it drops its previously synced clean rows, resets its revision cursor to `0`, and downloads the new generation while keeping any unsynced local edits.

### Advisory lock

A Postgres lock taken under a number the application chooses, held until the transaction ends. A second insert or update for the same user cannot pass the quota check while the first transaction holds the lock.

### Alt-of

A Wiktionary link from one spelling to another spelling of the same word. A lookup follows one alt-of automatically, the same way it follows a [form-of](#form-of), and both count toward the same depth.

### Better Auth

The library that signs the user in with GitHub or Google and sets the session cookie. See [better-auth.com](https://www.better-auth.com).

### Cache-Control

The response header that tells browsers and shared caches whether to store the body. `private, no-store` means the user’s library must not be stored. `no-store` on an empty define means a miss must not be served again as if it were the answer. A successful definition is public: a shared cache may keep it for a day and serve it stale for a week while fetching a new copy (`s-maxage=86400, stale-while-revalidate=604800`).

### Cascade

Postgres deletes rows that point at a row just deleted. Deleting the auth user removes that user’s sessions, OAuth account row, `account_sync` row, preferences, texts, lookups, contexts, and tombstones. Clear data deletes the app rows in one transaction, increments [account epoch](#account-epoch), and leaves the user, the sessions, and the OAuth account row in place.

### Clickjacking

A click meant for someone else’s page landing on a button in this app, usually because the app was shown in a transparent frame. A framing policy is what prevents it. See [CSP](#csp).

### Code point

One Unicode character, matching `char_length` in Postgres. A letter is one. Many emoji are one code point and two units in JavaScript’s string length. See [UTF-16](#utf-16).

### Context sentence

The sentence around a clicked word, stored once per `(language, lemma, sentence)` under a deterministic SHA-256 id (`ctx_<base64url>`). Deleting the last history row that used it removes the row and writes a tombstone; looking up a word in that sentence again clears the tombstone and restores the context. Deleting a text does not remove its contexts.

### CSP

Content-Security-Policy. A response header telling the browser what it may load and which sites may embed the page. `frame-ancestors 'none'` means this page may not be put in a frame.

### CSRF

A change made to the account by a request from another site, using this browser’s session cookie. This app does not send its own CSRF token. The cookie’s [SameSite](#samesite) value of `Lax`, and the [Origin](#origin) check on account routes, are what stop that request.

### Dexie

The library the browser code uses to open [IndexedDB](#indexeddb).

### Diacritic

A mark attached to a letter, such as an accent or a macron. Unicode calls the decomposed form a combining mark. Latin and Old English lookups also try the [headword](#headword) with these marks removed. Language Any does not, so a word Wiktionary stores without the mark can miss.

### Dirty

A local preference or row (`synced_at === ""`) edited since the server last accepted it. A [pull](#pull) leaves dirty local rows and preferences alone so an older download cannot overwrite an unpushed edit; the subsequent [push](#push) reconciles them using `base_rev`.

### Drizzle

The library that builds this app’s SQL. Values from the request are parameters, passed beside the query text.

### Effect

A function React runs after the browser has painted the update. The right place for a subscription such as “the browser came online.” Late for anything the frame just painted had to already show. See [paint](#paint) and [useLayoutEffect](#uselayouteffect).

### Epoch

A client-side counter bumped when the signed-in user changes, or when sign-out, cancel, clear, or close account starts. In-flight client work that captured an older epoch stops before applying its download or sending a further upload. Distinct from the server-stored [account epoch](#account-epoch).

### Form-of

A Wiktionary link from an inflected word to the entry it belongs to, such as from “ran” toward “run.” A lookup follows a single link like that automatically, up to a fixed depth. An [alt-of](#alt-of) link is followed on the same rule.

### Fresh session

A sign-in younger than ten minutes. Close account and clear data both require one. When the window has passed, the app starts an OAuth confirm and finishes the action after a fresh session returns.

### Headword

The dictionary form sent to Wiktionary for a click or a search. It can differ from the page title Wiktionary answers with.

### HSTS

HTTP Strict-Transport-Security. A response header that tells the browser to keep using HTTPS for this host. Sent only in production, so a development server on localhost is not forced onto HTTPS.

### IndexedDB

The database in the browser. Guest rows live in one database, and each account’s rows live in another. The app talks to it through [Dexie](#dexie).

### IPA

The International Phonetic Alphabet. Pronunciations in a definition are shown in it, cached in [IndexedDB](#indexeddb), and not written to Postgres.

### Isolate

One running copy of the server. On a serverless host each copy has its own memory, so a counter kept in a variable does not add up across copies.

### Kaikki

The project that extracts Wiktionary into structured data. [Wiktapi](https://api.wiktapi.dev) serves that extract. This app asks Wiktapi for one word and does not fetch a Wiktionary page.

### Lemma

The dictionary page a lookup settled on. The word the user clicked may be an inflected form of that page.

### localStorage

One small store for the whole origin. The active preference record is `glossamer.preferences`. The guest and each account have their own saved record, and a dirty edit belongs to the owner who made it.

### LRU

Least recently used. Past the cap on the local definition cache, the entries touched longest ago are dropped. Texts, lookups, and contexts are not dropped to make room.

### Neon

The hosted Postgres where account rows live. [Sync](#sync) and [Better Auth](#better-auth) write it from the server. The browser never opens the connection.

### NFC

Unicode Normalization Form C. A character is stored composed, so `é` is one [code point](#code-point) rather than `e` plus a [diacritic](#diacritic). [Headword](#headword) candidates start from the clicked word in this form.

### Nonce

A one-time value on a document response. The script policy allows a script that carries the same value. The home page is built for that request so the value exists; a page built ahead of time would not have it.

### nosniff

`X-Content-Type-Options: nosniff`. It tells the browser not to guess a content type, so a response is not treated as a script because of its bytes.

### OAuth

Sign-in by sending the browser to GitHub or Google and accepting the identity they send back. This app has no password. [Better Auth](#better-auth) runs that exchange.

### Origin

The scheme, host, and port a request claims to come from, such as `https://example.com`. Account changes reject an Origin header that is present and is neither this request’s own URL nor the configured auth URL. A request with no Origin header is allowed.

### Paint

The moment the browser shows a frame. An update made in an [effect](#effect) appears on a later frame. An update made while rendering is in the frame about to be shown.

### Parked row

A local row the server refused for a non-limit validation or constraint error. Later [push batches](#push-batch) skip it until the user deletes it or asks to try again. Sign-out will not discard it on the way out.

### Pool

The handful of database connections one server process is allowed to hold. App traffic uses [Neon](#neon)’s pooled connection string through a `pg` pool in that process. A public route that takes one and keeps it leaves sync and account routes waiting.

### Popover

An HTML element the browser itself shows, places against a trigger, and dismisses. The text list uses one, so the first frame is already next to the button that opened it.

### Prerender

HTML built before the request that will receive it. This home page is not prerendered, because the [nonce](#nonce) is chosen for that response.

### Pull

The download half of [sync](#sync). `GET /api/sync?since=<rev>` returns [pull slices](#pull-slice) of rows and tombstones whose [revision](#revision) is newer than the client’s `last_pulled_rev` cursor.

### Pull slice

One response from `GET /api/sync?since=<rev>`, carrying up to ~500 of the lowest-[revision](#revision) changes across texts, lookups, contexts, and tombstones, plus `cursor` and `done`.

### Push

The upload half of [sync](#sync). `POST /api/sync` sends [push batches](#push-batch) of dirty texts, lookups, contexts, tombstones, and preferences.

### Push batch

One `POST /api/sync` payload, capped at 500 items per kind (and ~2 MiB of text bodies per round so multi-passage uploads stay nimble).

### Revision

A per-user monotonic integer (`rev`) assigned while holding `FOR UPDATE` on `account_sync`. Every insert, in-place update, auto-fork, and tombstone advances `last_rev` contiguously, allowing clients to pull deltas since `last_pulled_rev` and detect concurrent edits via `base_rev`.

### Root locale

The locale `und`, for undetermined language. Case folding for Any uses it, rather than the browser’s locale. In a Turkish locale, `I` lowercases to `ı`.

### SameSite

A cookie attribute that decides when the browser attaches the cookie to a request from another site. `Lax` withholds the session cookie on a cross-site form post. `None` would send it, which is why those routes also check [Origin](#origin).

### Segmenter

`Intl.Segmenter`, the browser API that splits a passage into sentences and words for a language. The lookup code calls its locale helper `segmenterLocale`. Reader pages, the [context sentence](#context-sentence), and word buttons come from it. Any uses the [root locale](#root-locale).

### Session cache

Define results kept for this page load. Separate from the IndexedDB copy of definitions, and separate from any HTTP cache. Misses are left out of it.

### SSR

Server-side rendering. The server builds the first HTML and cannot see this browser’s [IndexedDB](#indexeddb) or [localStorage](#localstorage), so a preference read during that render returns the defaults.

### strict-dynamic

A [CSP](#csp) rule for scripts. A script is allowed when it carries the response [nonce](#nonce), and a script that trusted script loads is allowed too. Browsers that understand the rule ignore a host list such as `'self'`.

### Surface

The spelling that was clicked or typed. It can differ from the [headword](#headword) sent to the dictionary and from the [lemma](#lemma) the lookup settled on. Highlighting marks this spelling on the page.

### Surrogate pair

Two [UTF-16](#utf-16) units that are one [code point](#code-point). Many emoji are a pair. Splitting the pair leaves a broken character, so page and context cuts stay on a code-point boundary.

### Sync

Keeping texts, lookup history, context sentences, preferences, and tombstones aligned between this browser and the account using per-user [revisions](#revision) and [account epochs](#account-epoch). See [pull](#pull) and [push](#push).

### Token bucket

A limiter with a small stock of permits that refills over time, plus a burst for a short crowd. Callers beyond the burst are refused at once.

### Tombstone

A row recording that an id was deleted at a given [revision](#revision). Other devices pulling that revision remove their local copy, and stale creates for that id are suppressed. Context sentences whose deterministic id is looked up again at or after `deleted_at` clear the tombstone and re-insert cleanly.

### upgrade-insecure-requests

A [CSP](#csp) directive. The browser rewrites `http` URLs on the page to `https`. Production sends it. Development does not, so localhost is left on HTTP. See [HSTS](#hsts).

### useLayoutEffect

A React hook that runs after the document updates and before the browser paints. Used for values the next click or message will read, and for placing a menu in browsers that cannot anchor it with CSS.

### UTF-16

The encoding JavaScript uses for `string.length` and for slicing by index. Most letters are one unit. A character outside the basic multilingual plane, including many emoji, is a [surrogate pair](#surrogate-pair): two units, one [code point](#code-point). Slicing between the two units leaves a broken character.
