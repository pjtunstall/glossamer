# Glossary

Terms in [description](description.md), other docs, or discussions during work on this project, in the sense this app uses.

_(Note: Entries marked "Archived offline-sync" refer to the multi-device offline sync protocol preserved on git tag `archive/offline-sync-v1`. Entries marked "Archived lessons.md" are referred to only in `docs/lessons.md` on that tag, and not in [description](description.md).)_

### Account epoch

_(Archived offline-sync.)_ A per-user generation counter (`account_epoch` in `account_sync`) bumped on the server whenever Clear Account Data or a signed-in Import replaced the account in the retired sync engine.

### Advisory lock

A Postgres lock taken under a number the application chooses, held until the transaction ends. A second insert or update for the same user cannot pass the quota or row-cap check while the first transaction holds the lock.

### Alt-of

A Wiktionary link from one spelling to another spelling of the same word. A lookup follows one alt-of automatically, the same way it follows a [form-of](#form-of), and both count toward the same depth.

### Better Auth

The library that signs the user in with GitHub or Google and sets the session cookie. See [better-auth.com](https://www.better-auth.com).

### Cache-Control

The response header that tells browsers and shared caches whether to store the body. `private, no-store` means the user’s library must not be stored. `no-store` on an empty define means a miss must not be served again as if it were the answer. A successful definition is public: a shared cache may keep it for a day and serve it stale for a week while fetching a new copy (`s-maxage=86400, stale-while-revalidate=604800`).

### Cascade

Postgres deletes rows that point at a row just deleted. Deleting the auth user removes that user’s sessions, OAuth account row, preferences, texts, lookups, and contexts. Clear data deletes the app rows (`texts`, `lookups`, `contexts`, `preferences`) in one transaction and leaves the user, the sessions, and the OAuth account row in place.

### Clickjacking

_(Archived lessons.md)_ A click meant for someone else’s page landing on a button in this app, usually because the app was shown in a transparent frame. A framing policy is what prevents it. See [CSP](#csp).

### Code point

One Unicode character, matching `char_length` in Postgres. A letter is one. Many emoji are one code point and two units in JavaScript’s string length. See [UTF-16](#utf-16).

### Context sentence

The sentence around a clicked word, stored once per `(language, lemma, sentence)` under a deterministic NFC SHA-256 id (`ctx_<base64url>`). `contextSentenceStillUsed` asks whether a remaining lookup still names that clamped sentence. Deleting the last history row that used it removes the context row in the same transaction. Deleting a text leaves its contexts in place.

### CSP

Content-Security-Policy. A response header telling the browser what it may load and which sites may embed the page. `frame-ancestors 'none'` means this page may not be put in a frame.

### CSS mask

A stencil on an element. It does not paint a colour over the content. Each pixel of the stencil says how visible the text in that same place is: an opaque mask shows the text, transparent hides it, and a partial value shows it partly. The mask’s own pixels are not literally drawn; they’re just a way of specifying the trasparency of the pixels on which the mask is imposed. The scroll fade uses such a mask on `.panel__body`. See [The scroll fade](scroll-fade.md#what-a-css-mask-is).

### CSRF

A change made to the account by a request from another site, using this browser’s session cookie. This app does not send its own CSRF token. The cookie’s [SameSite](#samesite) value of `Lax`, and the [Origin](#origin) check on state-changing account routes, are what stop that request.

### Dexie

The library the browser code uses to open [IndexedDB](#indexeddb).

### Diacritic

A mark attached to a letter, such as an accent or a macron. Unicode calls the decomposed form a combining mark. Latin and Old English lookups request the [headword](#headword) with these marks removed. Language Any tries the marked spelling first, then without marks.

### Dirty

_(Archived offline-sync.)_ _(Archived lessons.md)_ A local preference or row (`synced_at === ""`) edited since the server last accepted it in the retired sync engine.

### Drizzle

The library that builds this app’s SQL. Values from the request are parameters, passed beside the query text.

### Effect

_(Archived lessons.md)_ A function React runs after the browser has painted the update. The right place for a subscription such as window focus or `BroadcastChannel`. Late for anything the frame just painted had to already show. See [paint](#paint) and [useLayoutEffect](#uselayouteffect).

### Epoch

_(Archived offline-sync.)_ _(Archived lessons.md)_ A client-side counter bumped when the signed-in user changed in the retired sync engine.

### Form-of

A Wiktionary link from an inflected word to the entry it belongs to, such as from “ran” toward “run.” A lookup follows a single link like that automatically, up to a fixed depth. An [alt-of](#alt-of) link is followed on the same rule.

### Headword

The dictionary form sent to Wiktionary for a click or a search. It can differ from the page title Wiktionary answers with.

### HSTS

HTTP Strict-Transport-Security. A response header that tells the browser to keep using HTTPS for this host. Sent only in production, so a development server on localhost is not forced onto HTTPS.

### IndexedDB

The database in the browser. Guest texts and the dictionary cache use [Dexie](#dexie). Glossamer opens `glossamer-guest` (guest texts, lookups, and contexts when signed out) and `glossamer-definitions` (the shared 100 MB [LRU](#lru) cache of public Wiktionary definitions used by both guest and signed-in sessions). During a signed-in import that is waiting for a recent session, `glossamer-pending-import` holds the chosen file until the import runs, the user cancels, or the confirm fails. Signed-in personal data is stored on the server rather than mirrored in IndexedDB.

### IPA

The International Phonetic Alphabet. Pronunciations in a definition are shown in it, cached locally in `glossamer-definitions`, and not written to Postgres.

### Isolate

One running copy of the server. On a serverless host each copy has its own memory, so a counter kept in a variable does not add up across copies.

### Kaikki

The project that extracts Wiktionary into structured data. [Wiktapi](https://api.wiktapi.dev) serves that extract. This app asks Wiktapi for one word and does not fetch a Wiktionary page.

### Lemma

The dictionary page a lookup settled on. The word the user clicked may be an inflected form of that page.

### Library event

A short Redis notice that a signed-in library write committed. It names `texts`, `lookups` (with a language), `preferences`, or `library`. It does not carry the passage. Other signed-in tabs receive it on `GET /api/realtime` and reload those rows over HTTP. This is not [sync](#sync).

### LibraryStore

The client storage interface (`src/lib/store/LibraryStore.ts`) with two implementations: `GuestStore` (backed by `glossamer-guest` IndexedDB and `localStorage`) when signed out, and `AccountStore` (talking directly to the server’s CRUD and account routes) when signed in.

### localStorage

One small store for the whole origin. `glossamer.preferences.guest` stores guest preferences (`language`, `languageLabel`, `highlighting`, `palette`), while `glossamer.preferences` caches the active palette so the boot script can apply the theme before hydration without a flash.

### LRU

Least recently used. Past the 100 MB cap on `glossamer-definitions`, the cached definitions touched longest ago are dropped. Texts, lookups, and contexts are never evicted to make room.

### Neon

The hosted Postgres where signed-in account rows and Better Auth tables live. Route handlers write it from the server; the browser never opens the connection.

### NFC

Unicode Normalization Form C. A character is stored composed, so `é` is one [code point](#code-point) rather than `e` plus a [diacritic](#diacritic). [Headword](#headword) candidates and deterministic [context sentence](#context-sentence) ids normalize strings to NFC.

### Nonce

A one-time value on a document response. The script policy allows a script that carries the same value. The home page is built for that request so the value exists; a page built ahead of time would not have it.

### nosniff

`X-Content-Type-Options: nosniff`. It tells the browser not to guess a content type, so a response is not treated as a script because of its bytes.

### OAuth

Sign-in by sending the browser to GitHub or Google and accepting the identity they send back. This app has no password. [Better Auth](#better-auth) runs that exchange.

### Origin

The scheme, host, and port a request claims to come from, such as `https://example.com`. State-changing account routes reject a request whose Origin header is missing or is neither this request’s own URL nor `BETTER_AUTH_URL`.

### Paint

_(Archived lessons.md)_ The moment the browser shows a frame. An update made in an [effect](#effect) appears on a later frame. An update made while rendering is in the frame about to be shown.

### Parked row

_(Archived offline-sync.)_ _(Archived lessons.md)_ A local row the server refused during background sync in the retired sync engine.

### Pool

The handful of database connections one server process is allowed to hold. App traffic uses [Neon](#neon)’s pooled connection string through a `pg` pool in that process.

### Popover

_(Archived lessons.md)_ An HTML element the browser itself shows, places against a trigger, and dismisses. The text list and header menu use popovers, so the first frame is already next to the button that opened it.

### Prerender

HTML built before the request that will receive it. The home page and the not-found page are not prerendered, because the [nonce](#nonce) is chosen for that response.

### Pull

_(Archived offline-sync.)_ _(Archived lessons.md)_ A delta download slice (`GET /api/sync`) from the retired multi-device offline sync engine.

### Pull slice

_(Archived offline-sync.)_ One cursor-bounded `GET /api/sync` response in the retired offline sync engine.

### Push

_(Archived offline-sync.)_ _(Archived lessons.md)_ Uploading locally dirty rows (`POST /api/sync`) in the retired offline sync engine.

### Push batch

_(Archived offline-sync.)_ One `POST /api/sync` upload payload in the retired offline sync engine.

### Recent session

A sign-in younger than ten minutes (`SESSION_RECENT_AGE_SECONDS`). Close account, clear account data, export, and import all require one. When the window has passed, the app starts an OAuth confirm and finishes the action after a recent session returns. A signed-in import keeps the chosen file in this browser until then.

### Revision

_(Archived offline-sync.)_ A per-user monotonic `rev` counter from the retired multi-device offline sync engine.

### Root locale

The locale `und`, for undetermined language. Case folding for Any uses it, rather than the browser’s locale. In a Turkish locale, `I` lowercases to `ı`.

### SameSite

_(Archived lessons.md)_ A cookie attribute that decides when the browser attaches the cookie to a request from another site. `Lax` withholds the session cookie on a cross-site form post. `None` would send it, which is why state-changing routes also check [Origin](#origin).

### Segmenter

`Intl.Segmenter`, the browser API that splits a passage into sentences and words for a language. The lookup code calls its locale helper `segmenterLocale`. Reader pages, the [context sentence](#context-sentence), and word buttons come from it. Any uses the [root locale](#root-locale).

### Session cache

Define results kept in memory for this page load. Separate from the `glossamer-definitions` IndexedDB cache, and separate from any HTTP cache. Misses are left out of it.

### SSR

Server-side rendering. The server builds the first HTML and cannot see this browser’s [IndexedDB](#indexeddb) or [localStorage](#localstorage), so a preference read during that render returns the defaults.

### strict-dynamic

A [CSP](#csp) rule for scripts. A script is allowed when it carries the response [nonce](#nonce), and a script that trusted script loads is allowed too. Browsers that understand the rule ignore a host list such as `'self'`.

### Surface

The spelling that was clicked or typed. It can differ from the [headword](#headword) sent to the dictionary and from the [lemma](#lemma) the lookup settled on. Highlighting marks this spelling on the page.

### Surrogate pair

Two [UTF-16](#utf-16) units that are one [code point](#code-point). Many emoji are a pair. Splitting the pair leaves a broken character, so page and context cuts stay on a code-point boundary.

### Sync

_(Archived offline-sync.)_ The retired local-first protocol (`archive/offline-sync-v1`) that mirrored account rows in per-user IndexedDB databases using revisions and tombstones. Replaced by direct server CRUD via [LibraryStore](#librarystore). A signed-in change on another device arrives as a [library event](#library-event), not through this protocol.

### Token bucket

A limiter with a small stock of permits that refills over time, plus a burst for a short crowd. Callers beyond the burst are refused at once.

### Tombstone

_(Archived offline-sync.)_ A deletion record in the retired sync engine. Under direct server CRUD, deletions remove rows directly in Postgres (or in `glossamer-guest` when signed out).

### upgrade-insecure-requests

A [CSP](#csp) directive. The browser rewrites `http` URLs on the page to `https`. Production sends it. Development does not, so localhost is left on HTTP. See [HSTS](#hsts).

### useLayoutEffect

_(Archived lessons.md)_ A React hook that runs after the document updates and before the browser paints. Used for values the next click or message will read, and for placing a menu in browsers that cannot anchor it with CSS.

### UTF-16

The encoding JavaScript uses for `string.length` and for slicing by index. Most letters are one unit. A character outside the basic multilingual plane, including many emoji, is a [surrogate pair](#surrogate-pair): two units, one [code point](#code-point). Slicing between the two units leaves a broken character.
