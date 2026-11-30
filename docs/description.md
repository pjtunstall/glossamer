# Glossamer

Glossamer is a single-page web app for language learners. The user picks a language and pastes a passage into the app, then clicks a word to see its definition beside the text. Definitions come from [Wiktapi](https://api.wiktapi.dev) (`GET /v1/en/word/…`). Wiktapi serves Wiktionary data that [Kaikki](glossary.md#kaikki) has processed. (Specifically, I’ve used the Wiktapi instance hosted by its author, Alex Lichter.) The browser does not call Wiktapi itself. It calls Glossamer’s route handlers, and those handlers fetch the response, trim it, and cache it.

The app works without an account. In guest mode, it stores texts, lookup history, [context sentences](glossary.md#context-sentence) for each word looked up, and a definition cache in [IndexedDB](glossary.md#indexeddb). Signing in with GitHub or Google turns on account storage. While the user is signed in, all user data except definitions is [synced](glossary.md#sync) with a Postgres database hosted by [Neon](glossary.md#neon).

This document describes the code as it runs. That includes the limits, the failure modes, and the places where data can still be lost, come back after a deletion, or be left inconsistent.

## Contents

- [Stack and entry points](#stack-and-entry-points)
- [What the user can do](#what-the-user-can-do)
- [Configuration](#configuration)
- [Data model](#data-model)
  - [Browser](#browser)
  - [Server](#server)
- [What leaves the browser](#what-leaves-the-browser)
- [Lookup behavior](#lookup-behavior)
- [Sync rules](#sync-rules)
- [Auth lifecycle](#auth-lifecycle)
- [Import](#import)
- [Wiktapi proxy](#wiktapi-proxy)
- [Rendering and page model](#rendering-and-page-model)
- [Call graphs](#call-graphs)
- [Rate limiting](#rate-limiting)
  - [Inbound (this app)](#inbound-this-app)
  - [Outbound (Wiktapi)](#outbound-wiktapi)
  - [Auth](#auth)
  - [Vercel Firewall](#vercel-firewall)
- [Reviewer notes](#reviewer-notes)

## Stack and entry points

- Next.js App Router (`next` 16), with one UI route. `src/app/page.tsx` renders `AppShell`. `AppShell` is the composition root. `useLibrary`, `useLookup`, and `useAccount` own the library, the definitions, and the account flows. The header, the definitions column, the reader column, and the dialogs live under `src/components/app/`.
- Postgres on Neon via [Drizzle](glossary.md#drizzle) (`src/lib/server/postgres.ts`). App traffic uses the [pooled](glossary.md#pool) `DATABASE_URL`. `sslmode` is always rewritten to `verify-full`, including when the URL says `disable` or `allow`.
- Auth is [Better Auth](glossary.md#better-auth) with the Drizzle adapter, and [OAuth](glossary.md#oauth) only (`src/lib/auth.ts`). GitHub and Google are registered only when both the client id and the secret are set. The auth config has no email/password provider. `user.deleteUser` is enabled, and it succeeds only while the session is younger than `SESSION_FRESH_AGE_SECONDS` (10 minutes). Sessions are Better Auth cookies (`nextCookies()`). In production the process refuses to boot unless `BETTER_AUTH_URL` starts with `https://`.
- Browser storage is [Dexie](glossary.md#dexie) on IndexedDB (`src/lib/db/schema.ts`), plus [`localStorage`](glossary.md#localstorage) for preferences. The active record is one key. The guest and each account also have a saved record.

There is no `middleware.ts`. Document requests go through `src/proxy.ts`, which sets the [CSP](glossary.md#csp) [nonce](glossary.md#nonce) for that request. The proxy does not enforce auth. Each route handler enforces auth itself, or it does not.

| Route | Auth | What it does |
| --- | --- | --- |
| `GET /api/define?word&lang` | None | Proxies one word lookup to Wiktapi and returns a trimmed JSON body. |
| `GET /api/languages` | None | Proxies the Wiktapi language list. If this process already holds the list, that copy is served without another upstream request. |
| `GET/POST /api/auth/[...all]` | Better Auth | OAuth start, callback, session, sign-out, delete-user. |
| `GET /api/sync` | Session | Returns one page of this user’s preferences, texts, lookups, contexts, and [tombstones](glossary.md#tombstone). The client asks for the next page until every kind is done. [`Cache-Control`](glossary.md#cache-control) is `private, no-store`. |
| `POST /api/sync` | Session | Upserts preferences when the client’s `updatedAt` is not older than the server row; inserts texts, lookups, and contexts. `Cache-Control` is `private, no-store`. |
| `DELETE /api/sync?kind&id` | Session | Deletes one text or one lookup for this user. A missing or overlong id, or a kind other than text or lookup, is 400 and writes nothing. `Cache-Control` is `private, no-store`. |
| `DELETE /api/account/data` | [Fresh session](glossary.md#fresh-session) | Deletes this user’s app rows. Does not delete the auth user. Refused unless the session is younger than `SESSION_FRESH_AGE_SECONDS`. `Cache-Control` is `private, no-store`. |

Routes that change data read the Better Auth session from the incoming request headers. Every Postgres query on app tables includes `user_id = session user`. The app does not add its own [CSRF](glossary.md#csrf) token. `POST /api/sync`, `DELETE /api/sync`, and `DELETE /api/account/data` reject a request when the [`Origin`](glossary.md#origin) header is present and is neither the request URL nor `BETTER_AUTH_URL`. A missing `Origin` is allowed. Fetches that change state are same-origin `fetch` calls, and they send the session cookie (`credentials` defaults to `same-origin`). A sync upload larger than `SYNC_MAX_BODY_BYTES` is refused before it is parsed.

Inbound and outbound rate limits, including the Vercel Firewall rule and Better Auth’s limiter, are described under [Rate limiting](#rate-limiting).

Every response sends `Content-Security-Policy: frame-ancestors 'none'`, `X-Frame-Options: DENY`, `X-Content-Type-Options:` [`nosniff`](glossary.md#nosniff), `Referrer-Policy: no-referrer`, and `Permissions-Policy: camera=(), microphone=(), geolocation=()`. Document responses also get a nonce CSP from `src/proxy.ts`: `default-src 'self'`, nonce scripts with [`strict-dynamic`](glossary.md#strict-dynamic), `object-src 'none'`, `base-uri 'self'`, and `form-action 'self'`. The home route sets `instant = false` and waits for the request, so that nonce can be applied. The home route is not [prerendered](glossary.md#prerender). Development adds `'unsafe-eval'` and does not send [`upgrade-insecure-requests`](glossary.md#upgrade-insecure-requests). Production responses also send [`Strict-Transport-Security`](glossary.md#hsts)`: max-age=63072000; includeSubDomains`. A development server does not send that header, so localhost is not pinned to HTTPS.

## What the user can do

In a landscape layout, definitions are on the left and the reader is on the right. In a portrait layout, the reader is on top, and definitions stay hidden until the header toggle or a word click opens them.

The first HTML is the header alone, with the mark spinning. It does not say that texts are loading, because the server cannot see IndexedDB, and a signed-in browser may hold newer rows than the account. A status sentence waits 200ms. If the shell is still up, it says “Checking for saved texts…”. It changes to “Loading saved texts…” only once a text has been read from this browser’s IndexedDB, or a sync download page has arrived that contains one. A load that finishes within those 200ms shows neither sentence. A library with no texts stays on the checking line until the shell is replaced by the app. The shell stays up through the session check and the local list. When this load is treated as a new sign-in, and there is nothing to ask about guest rows, the shell also stays up through the sync that follows. Once the app is showing, the same mark spins during a lookup, while the session or the language list is still loading, while a provider sign-in request is in flight, while sign-out is in progress, and while the choice about guest data is copying, discarding, or cancelling.

**Add a text.** The user searches the Wiktapi language list (plus a synthetic “Any | ?”), pastes a passage, and optionally types a title. Submit refuses a passage longer than 20,000 Unicode [code points](glossary.md#code-point), which are not [UTF-16](glossary.md#utf-16) units. When the text fits, it is written locally, and then synced if the user is signed in. The reader shows one page at a time.

**Edit a text.** The Edit text button opens that same form, already filled in. Saving an unchanged draft does nothing. A title-only change keeps the id. Once the row has been synced, that change is [pushed](glossary.md#push) as a title update. A body or language change on a row that has not been synced yet is written over that same id. A body or language change on a synced row is one local transaction. The old row is deleted, an unsynced tombstone is written, and a new id is stored with `replaces_id` pointing at the old one. The next sync sends that pair as `textReplacements`. The server writes a tombstone for the old id and inserts the new text in one Postgres transaction, so the account does not drop the old passage unless the new one is stored. If that transaction rolls back, the account still has the old text and this device keeps the edit for a retry. Lookup history stays with the language, not with the text id.

**Read and look up.** Each word-like token is a button. A click resolves the word against Wiktionary and shows the entry. A hit appends a history row for that language. A miss is shown and is not stored. The history list is the default definitions view. Clicking a history row shows it again and does not add a row. A trash control deletes that history row. The Highlight item in the menu marks every case-insensitive match of the last clicked [surface](glossary.md#surface) on the current page. A header search looks up a typed word in the language of the open text, with an empty context sentence. A search that misses is not stored either.

**Account.** Sign in is GitHub, Google, or both, whichever credentials exist. The header mark spins from the click until the browser leaves this page. If the provider request throws, returns an error, or does not include a redirect URL, the mark stops and the dialog says sign-in could not be started. The mark spins again while sign-out uploads pending rows and ends the session. The sign-in dialog says that signing in starts saving texts, lookup history, and context sentences to the account. If this browser still has guest rows, a second dialog offers three choices: bring them into the account, discard them, or cancel. Cancel signs out, leaves the guest rows alone, and leaves this browser’s account database in place. Sign out uploads pending rows, deletes the local account database, and signs out. If that upload fails, or if rows were refused and [parked](glossary.md#parked-row), the session stays and the local rows stay. Rows on the server stay. Menu → Clear data wipes the guest database when the user is signed out. When the user is signed in, it wipes the app data for the account, on the server and in this browser, and leaves the sign-in in place. Clear data while signed in is accepted only while the session is younger than 10 minutes. Copies already stored on other devices stay there. Either way, the saved language is set back to Any, and highlighting is set back to on, and that default is not uploaded until the user changes it. Menu → Close account deletes the Better Auth user first. This browser’s account database is wiped only after that succeeds. The language slot returns to the defaults, so a new account on this browser does not start from the closed account’s preferences. When the user is deleted, foreign keys [cascade](glossary.md#cascade), so preferences, texts, lookups, and contexts go with the user. Sign out restores this browser’s guest language. The first time there is no guest record, the guest keeps a clean copy of the account’s last language, and that copy is not uploaded on the next sign-in.

**Export / import.** Export downloads the active database (guest or account) plus preferences as JSON. Import replaces texts, lookups, and contexts in the active database. When the user is signed in, a confirmation says that import replaces the account, that any row absent from the file is deleted, and that a file over a size limit is not imported, so the passages already stored stay. Guest import does not ask before a file that fits. A file over a size limit is refused for a guest as well, and the note says nothing was imported.

Info and legal copy are in the reader panel (`AppShell`). Dictionary text is rendered as React text nodes. The app does not use `dangerouslySetInnerHTML`. External links use `target="_blank"` and `rel="noreferrer"`.

## Configuration

All tunable limits live in `src/lib/config.ts`. Postgres `CHECK` constraints, the texts-quota trigger, the lookup and context caps in `drizzle/0006_row_caps.sql`, the tombstone cap in `drizzle/0007_deletion_cap.sql`, and the lookup-chain shape check in `drizzle/0009_lookup_chain_shape.sql` repeat the same numbers. Lengths are Unicode code points (`char_length` / `charLength`), not UTF-16 units.

| Name | Value | Meaning |
| --- | --- | --- |
| `EDITION` | `en` | Only the English Wiktionary edition is requested. |
| `PAGE_SIZE` | 5000 | Target code points per reader page. |
| `CONTEXT_MAX` | 300 | Max saved context sentence. |
| `MAX_TEXT_CHARS` | 20,000 | Max one source text. |
| `MAX_TEXTS_MB` | 20 | Max total saved texts per user. |
| `MAX_LOOKUPS` | 10,000 | Max lookup history rows per user. A further row is refused. |
| `MAX_CONTEXTS` | 10,000 | Max context sentences per user. A further row is refused. |
| `MAX_TITLE_CHARS` | 48 | Title length. |
| `MAX_LANGUAGE_CHARS` | 32 | Language code. |
| `MAX_LANGUAGE_LABEL_CHARS` | 120 | Language label. |
| `MAX_SURFACE_CHARS` | 500 | Clicked or typed word stored in history. |
| `MAX_LEMMA_CHARS` | 500 | Settled [lemma](glossary.md#lemma). |
| `MAX_LOOKUP_SENTENCE_CHARS` | 600 | Sentence stored on a history row. |
| `MAX_ID_CHARS` | 64 | Client-generated row id (UUIDs are 36). Must match `[A-Za-z0-9_-]`. |
| `DEFINITIONS_MAX_MB` | 100 | [LRU](glossary.md#lru) cap on the local definition cache. |
| `FORM_OF_MAX_DEPTH` | 3 | Auto-followed [form-of](glossary.md#form-of) / [alt-of](glossary.md#alt-of) steps. |
| `SYNC_BATCH` | 500 | Max rows of each kind per sync request. |
| `SYNC_INBOUND_BURST` / `SYNC_INBOUND_PER_MINUTE` | 100 / 120 | Per-[isolate](glossary.md#isolate) cap on `/api/sync` for one user. |
| `DEFINE_INBOUND_BURST` / `DEFINE_INBOUND_PER_MINUTE` | 30 / 60 | Per-isolate cap on `/api/define` and `/api/languages` for one client address. |
| `SYNC_MAX_BODY_BYTES` | 48 MiB | Largest sync upload body that is buffered. |
| `MAX_DELETIONS` | 30,000 | Max tombstones per user. A further deletion drops the oldest tombstone. |
| `SESSION_FRESH_AGE_SECONDS` | 600 | Close account and clear account data are accepted only while the session is younger than this. |
| `SYNC_FETCH_TIMEOUT_MS` | 30,000 | One sync page, sync upload, or account-data deletion. Not sent again until the next sync, sign-out, or clear. |
| `WIKTAPI_RATE_PER_MINUTE` | 30 | Refill rate of the outbound [token bucket](glossary.md#token-bucket). |
| `WIKTAPI_RATE_BURST` | 8 | Bucket capacity and the deepest queue. A further caller is refused immediately. |
| `WIKTAPI_RATE_WAIT_MS` | 5,000 | Max wait for a token before HTTP 429, measured from the call. |
| `WIKTAPI_MAX_BODY_BYTES` | 8 MiB | Largest Wiktapi body this server will buffer. |
| `LANGUAGE_LIST_TTL_MS` | 86,400,000 | How long this process reuses a language list without taking a token. |
| `DEFINITION_SCHEMA_VERSION` | 1 | Stale cached entries are dropped and refetched. |
| `LOOKUP_STRIP_DIACRITICS_LANGS` | `ang`, `la` | Request only the [headword](glossary.md#headword) with [diacritics](glossary.md#diacritic) removed. Every other language requests the marked spelling first, then the unmarked spelling. |
| `LOOKUP_ETH_TO_THORN_LANG` | `ang` | Also try lowercase eth rewritten to thorn. History still stores the clicked spelling. |

The text quota for each user is an estimate: `(char_length(title) + language + language_label + content) * 2`, compared with 20 MiB. The figure is not the byte size of the UTF-8 string. Before a new text id is added to the sum, the trigger takes an [advisory lock](glossary.md#advisory-lock) for that user and holds it until the transaction ends. Two inserts then cannot both pass the check. An id that already exists skips the lock and the sum. Lookup history and context sentences use the same kind of lock, and then a row count. Past 10,000 of either kind, the new row is refused and the older rows stay. Tombstones use lock class 4. Past 30,000, the oldest tombstone for that user is deleted and the new id is stored. An id that already has a tombstone does not evict another.

## Data model

### Browser

`localStorage["glossamer.preferences"]` holds the active record: `{ language, languageLabel, highlighting, updatedAt,` [`dirty`](glossary.md#dirty) `, ownerId }`. `ownerId` is null for the guest. The guest record is also stored at `glossamer.preferences.guest`, and each account at `glossamer.preferences.user.{id}`. Sign-in loads that account’s saved record. When this browser has none, the account starts from the defaults, clean, so a guest edit is not copied and is not pushed. A stored record with no `ownerId` is kept for the guest. Sign-out saves the account record and restores the guest record. The first sign-out, with no guest record yet, copies the account’s language and highlighting into a clean guest record. Defaults are language `?` (“Any”), highlighting on, `dirty: false`, and `updatedAt: null`. `updatedAt` is the server time that this browser last accepted for that owner. A user edit sets `dirty` and leaves `updatedAt` unchanged. Reads during [SSR](glossary.md#ssr) return the defaults, so the server-rendered page does not depend on `localStorage`.

The paste form’s `draftLanguage` and `draftLanguageLabel` are form state. A sync does not overwrite them while the form is open. Choosing a language, by click or Enter, writes the preference, and so does submitting the form. If a language search has a single hit, that row is highlighted, and the preference is not written.

IndexedDB database name:

- signed out: `glossamer-guest`
- signed in: `glossamer-user-{betterAuthUserId}`

`setDbUser` switches which database `getDb()` returns. Stores:

| Store | Contents | Evicted automatically? |
| --- | --- | --- |
| `texts` | `id`, `title`, `language`, `languageLabel`, `content`, `created_at`, `synced_at`, `title_dirty` (absent means false), `replaces_id` when this unsynced row replaces a synced text | No. An insert over the per-text cap or the total cap is rejected. |
| `deletions` | `kind` (`text` \| `lookup` \| `context`), `id`, `deleted_at`, `synced_at` | No. Kept. |
| `lookups` | `id`, `language`, `edition`, `surface`, `sentence`, `lemma`, `chain` (page titles shown; absent on old rows), `status` (`found` \| `not_found`), `looked_up_at`, `synced_at`, `found_dirty` when a synced miss became a hit | No. A new row past 10,000 is refused. |
| `contexts` | `id`, `language`, `lemma`, `sentence`, `created_at`, `synced_at`. Unique on language + lemma + sentence. `sync_error` when the server refused the row. | No. A new row past 10,000 is refused. |
| `definitions` | Key `[edition, language, headword]`, trimmed JSON, timestamps, `schema_version` | Yes. LRU above 100 MB. Never synced. |

Those caps apply to each database on its own. This origin keeps `glossamer-guest` and one `glossamer-user-{id}` database for every account that has signed in here. Nothing limits how many of those databases remain. Sign out, Clear data, and Close account empty the active database. Signing in as a different account leaves the previous one in place, and so does a session that ends without one of those three. Cancel on the guest prompt leaves the account database in place as well. Every database on the origin counts toward the browser’s storage quota.

`synced_at` is `""` until the server accepts the row. A refused text, lookup, or context keeps `sync_error` and is not sent again until that code is cleared. Ids are `crypto.randomUUID()` for rows that the app creates. Import and sync accept an id only when it is 1–64 characters of ASCII letters, digits, `_`, or `-`. A lookup that the app inserts has `status: "found"`. `not_found` stays valid on a row that is already stored, and import and sync still accept it.

After the first successful recorded lookup, the app calls `navigator.storage.persist()` once per page load (`src/lib/storagePersist.ts`). The browser may still refuse. Guest data can disappear if the browser evicts storage.

### Server

App tables (`src/lib/server/schema/app.ts`), all keyed by the Better Auth user id:

- `preferences` — one row per user. Language, label, highlighting, `updated_at`.
- `deletions` — `(user_id, kind, id)` with `kind` in `text | lookup | context`, plus `deleted_at`. Tombstones are kept. A missing id in a [pull](glossary.md#pull) is not a deletion.
- `texts` — primary key `(user_id, id)`. `CHECK` lengths. The `BEFORE INSERT` trigger `texts_enforce_user_quota` takes an advisory lock for that user, then rejects a new id that would pass 20 MiB. Re-inserting an id that already exists skips the lock and the check.
- `lookups` — primary key `(user_id, id)`. `CHECK` lengths. `chain` is null, or at most 12 non-empty elements of at most 500 characters (`glossamer_lookup_chain_ok`, `drizzle/0009_lookup_chain_shape.sql`). The `BEFORE INSERT` trigger `lookups_enforce_user_cap` locks that user and rejects a new id past 10,000 rows. Re-inserting an id that already exists skips that check.
- `contexts` — primary key `(user_id, id)`, plus a unique key on `(user_id, language, lemma, sentence)`. `CHECK` lengths. The `BEFORE INSERT` trigger `contexts_enforce_user_cap` locks that user and rejects a new id past 10,000 rows. Re-inserting an id that already exists skips that check.

`ON DELETE CASCADE` from `user.id` removes these rows when the auth user is deleted.

Better Auth’s own tables (`user`, `session`, `account`, `verification`) are in `src/lib/server/schema/auth.ts`. `session` stores `ip_address` and `user_agent`. `account` has columns for the OAuth `access_token`, `refresh_token`, and `id_token`, because that is Better Auth’s table. The hooks for creating and updating an account store null in those three fields, and `drizzle/0008_null_oauth_tokens.sql` clears rows that were already written. The app never reads them. Closing the account still cascades from `user` and removes the row. Clear data does not.

Definitions are not stored on the server. They can be rebuilt from Wiktapi.

## What leaves the browser

| Destination | When | Payload |
| --- | --- | --- |
| This origin, `/api/define` | Cache miss for a headword | `word`, `lang` (the text’s language code, or `?` for Any). |
| This origin, `/api/languages` | Once per page load | Nothing sensitive. |
| This origin, `/api/sync` | Signed in: load, `online`, after a local write, sign out, import | Full text bodies, history rows (surface, sentence, lemma, status), context sentences, language preference. |
| This origin, `/api/account/data` | Clear data while signed in | Session cookie only. |
| Better Auth | Sign-in, sign-out, close account | OAuth redirect. Provider receives Better Auth’s authorization request, not the user’s texts. |
| Wiktapi | Server-side, from the define and languages routes | The looked-up word and optional `lang`. `User-Agent: Glossamer/0.1 (+https://github.com/pjtunstall/glossamer)`. |
| Neon | Server-side | Whatever sync and Better Auth write. |

Source texts, and the sentences around clicked words, are personal content. They are always stored in the browser. They are stored on the server when the user is signed in and sync succeeds. They are not sent to Wiktapi. Only the individual headword is.

Wiktionary glosses, examples, [IPA](glossary.md#ipa), and inflection forms are shown in the panel and cached in IndexedDB. They are not written to Postgres.

## Lookup behavior

Candidate headwords (`normaliseHeadwords`) start with the [NFC](glossary.md#nfc) surface. Next is that string, lowercased in the language of the text ([`segmenterLocale`](glossary.md#segmenter)). Any uses the [root locale](glossary.md#root-locale) `und`, not the browser’s locale. For every language except Latin and Old English, those two forms are then requested again with [diacritics](glossary.md#diacritic) removed. The marked spelling is asked first. The unmarked spelling is asked only when the marked spelling returned no entry. For Latin (`la`) and Old English (`ang`), diacritics are removed before either form is requested. Wiktapi indexes those headwords without length marks, and the marked spelling is not requested. For Old English, the lowercase form is also requested with `ð` rewritten to `þ`. Eth stays in the request, because it is a letter. The first candidate that returns at least one entry wins. Highlighting and form-of deduplication use the same fold. With language Any (`?`), the define route omits Wiktapi’s `lang` filter and keeps entries for every language. Any follows the general rule, so a marked Latin or Old English spelling is requested as written and then without marks.

A hit is followed automatically when every `form_of` and `alt_of` across its entries names a single next word, up to three steps. If there are several targets, they become links, and the history row’s lemma stays null until the user opens one. Opening a link fetches that word and appends it. The app does not follow further on its own. The next targets stay as links, and the lemma recorded for the click is the word that was opened. If the link fails, the entries that are already open stay, and the error is shown on that link. If the chain is still a single form-of when the depth runs out, that further target stays in `pendingLemmas` as a link. The stored lemma is the last page that was opened. The history row stores that chain: the page titles, in order.

Network errors, timeouts, HTTP 429, and a genuine miss are not written to history or to the [session cache](glossary.md#session-cache). The panel shows an error with a Try again button, or the miss with a field for another form. Try again calls `runLookup` again. Try again skips the session cache, and so does submitting a word from the search or from “Try another form”. “Try another form” displays and highlights the word that was submitted. That word is recorded only when it is found.

`fetchDefine` keeps a session cache of hits only, for the lifetime of the page. An empty 404 is not stored there. `clearDefineCache` runs when the signed-in user id changes. Empty responses, overlong responses, and error responses from `/api/define`, including 400, 429, 502, and 504, use `Cache-Control: no-store`. Successful definitions use `Cache-Control: public, s-maxage=86400, stale-while-revalidate=604800`. A define request that does not finish within `LOOKUP_FETCH_TIMEOUT_MS` (20 seconds) fails once. The panel clears “Looking up…”, shows the error and Try again, and writes nothing. The server answers 504 with `no-store`. Try again is the only retry. The Wiktapi token bucket waits at most 5 seconds from the moment the lookup asks for a token, then returns 429. That wait is not a retry. A caller beyond the burst of 8 is refused immediately and does not join the queue. The route answers 400, and does not take a token, when the word is longer than 500 code points, or when a language code other than Any is longer than 32.

Found definitions are written to IndexedDB under the Wiktapi page title (`entry.word`) and also under the headword that was requested, so the next lookup of the clicked surface finds the hit. The session cache is keyed by the requested language and word. IndexedDB still stores hits only.

The context sentence (`contextSentenceForOffset`) is the `Intl.Segmenter` sentence that contains the click, when that sentence is at most 300 code points. Otherwise it is a window of 300 code points around the word, cut on spaces and never inside a [surrogate pair](glossary.md#surrogate-pair). That string is stored on the history row, and shortened to 600 code points if it is longer. When a lemma is settled, the same string is also stored in `contexts` under `(language, lemma, sentence)`, if that triple is new. The triple is a unique index, so two overlapping lookups store one row. Opening an older database drops extra copies of that triple first. The row that is kept has the oldest `created_at`, and then the smaller id. A miss gets neither a history row nor a context row. A header search stores an empty sentence when the word is found, and an empty sentence is not inserted into `contexts`.

Clicking a history row does not insert a row. A stored chain is fetched title by title, so a two-step open comes back as the same entries. An older row with no chain still opens. The app requests the surface, then the stored lemma, and a direct form-of target when that target is the lemma under the case fold of the text’s language. A `not_found` row that is already stored, from an earlier session or an import, is still listed, dimmed. Clicking it fetches again. A hit updates that same row to `found`, fills in the lemma and the chain, and clears `synced_at`. If the server already had the miss, the next sync updates those fields only. A repeated miss leaves that row as it is and does not add another. A new click in the text, a header search, and “Try another form” append a row only when the word is found. If the row’s lemma is set, it loads saved context sentences for display.

Removing a text deletes that text only. In the same transaction it writes a local tombstone, whether or not the row had been synced. Lookup history and context sentences for that language stay, including rows that came from other texts. After the deletion, the reader reloads the library from the database. If another text was open, it stays. If the removed text was open and other texts remain, the last remaining row opens, in `created_at` order. If the library is empty, the paste form opens. Deleting a history row writes a tombstone for that lookup. If no remaining lookup in that language has the same lemma and sentence, the app writes a tombstone for the context row in the same transaction. The next sync pushes those tombstones.

## Sync rules

Saving is local-first. The UI writes IndexedDB, then calls `runAccountSync` if there is a session. In brief, user data is synced on load, after a local write, when the browser comes online, on sign out, and after import. Definition bodies are the exception. In detail:

1. `GET /api/sync` returns one page of each kind, up to 500 rows, ordered by id with the [collation](glossary.md#collation) `"C"`. Deletions are ordered by kind, then id, the same way. The response says whether that kind is finished and, if not, the last id on the page. The client asks again with that id until texts, lookups, contexts, and deletions have each finished. A page adds the rows it carries. It does not delete a local row that the page left out, even when the page finishes its kind. Only a tombstone listed on the page removes a row. If a later page fails, the pages that were already applied stay, the download is not finished, and unsynced creates, title updates, and tombstones are still uploaded. Ids are ASCII, so the client’s string comparison matches that order.
2. The active preference record belongs to the signed-in user. Sign-in loads that user’s saved record, or a clean default when this browser has none. A dirty guest edit stays on the guest record and is left out of the upload. If the active record is clean, server preferences replace it, including `updatedAt`. A dirty edit by this user is kept.
3. Remote tombstones delete the local row and are stored as already synced. A row is inserted and marked synced when its `id` is absent locally and it has no tombstone. Existing local ids are left unchanged, except a title, which is copied from the server when the local row is not `title_dirty`. Content is not updated.
4. Local titles are made distinct (`Untitled {language}`, then `" 2"`, `" 3"`, …). Synced rows come first, ordered by `created_at` and then id. A rename sets `title_dirty` and does not clear `synced_at`.
5. Unsynced rows, unsynced tombstones, dirty titles, and text replacements are `POST`ed in batches of 500, at most 20 rounds per sync. If that cap stops the upload while rows are still pending, the client starts another pass, up to five passes. A create is not sent when its id already has a local tombstone. While the new row still exists, a row with `replaces_id` is not sent as a normal create, and the tombstone for the old id is not sent as a normal deletion. They travel together as `textReplacements`. Accepted ids are marked with the server’s `syncedAt`. An accepted replacement also marks the old tombstone synced and clears `replaces_id`. A create that the server suppresses, because a tombstone already exists, is deleted locally. An id that the server already has is accepted only when the stored body matches. A different body is `conflict`. The row is parked and is not marked synced. Title is not part of that comparison. If a replacement is refused, the new row is parked and the tombstone stays unsynced, so a later try sends the pair again. The old id stays out of ordinary deletions until that new row is gone.

Server insert semantics:

- Preferences are sent only when the local record is dirty. The body includes the `updatedAt` that the client last saw. If the server row is newer, the push is rejected. A clean client takes the server row. A dirty client keeps its values and moves `updatedAt` up to the server time, so the next push can be accepted. Otherwise the server runs `INSERT … ON CONFLICT (user_id) DO UPDATE`, and `updated_at` becomes the time of that push. A clean sync does not change the preference time, and it does not recreate a deleted row.
- Texts, lookups, and contexts use `INSERT … ON CONFLICT DO NOTHING` for the body. A second push of the same `(user_id, id)` does not change content, lemma, or sentence. Title is the exception: a `titleUpdates` entry runs `UPDATE` of `title` only. A `textReplacements` entry is separate. One Postgres transaction deletes the old text, writes its tombstone, and inserts the new text. If the new id is already stored with the same body, the insert is skipped and the tombstone still commits. If the new id is already stored with a different body, or the quota or a constraint fails, the transaction rolls back and the old text stays. Ordinary deletions in the same request do not apply to an id that is the `oldId` of a replacement. If a tombstone exists for an id, a normal insert is suppressed and the row is not stored. The upload loads tombstones only for the ids in that request, after the tombstone inserts and the replacement transactions, so a tombstone written in the same request is visible. Tombstones are `INSERT … ON CONFLICT DO NOTHING` after the live row is deleted. They are kept until the user has 30,000. Storing one more id drops the oldest tombstone (`deleted_at`, then kind, then id). An id that was dropped can be inserted again. `DELETE /api/sync` writes the same tombstone for one text or one lookup. A missing or overlong id is 400 and writes nothing.
- A context is not accepted under a new id when `(user_id, language, lemma, sentence)` is already stored. The response lists the existing id in `settled`. The client deletes its duplicate and keeps the existing id, marked synced.
- The text quota, the caps on lookups and contexts, and the length checks reject individual items. The response lists them in `rejected` and still returns 200. A quota, a row cap, or a length failure is a limit error. Any other refusal is stored on the row as `sync_error` and left out of later batches, so it cannot sit at the front of the queue. The note names the text or the looked-up word, and it stays until that row is deleted or Try again clears the code. An unknown database error is not described as a size limit. A batch that accepts nothing still continues to later ids.
- Field strings are shortened to their maximum. That covers title, language, sentences, lemma, and surface. Text **content** is rejected when it is longer than 20,000 code points. It is not truncated. Invalid ids, empty titles, and bad dates are rejected. An id from the client is accepted when it is 1–64 characters of `[A-Za-z0-9_-]`.

Account work shares one queue: sync, preference posts, remote deletions, the sign-in choice, sign-out, clear, and close account. A sync captures an [epoch](glossary.md#epoch) when it starts. Sign-out, cancel, clear, close account, and a change of signed-in user advance that epoch. A sync that has already started does not apply its download, or send a further upload, after the epoch changes. The `"online"` event does not start a sync while the sign-in dialog is open, or while a teardown is in progress.

Each page of a sync download, each sync upload, and each deletion of account data aborts after 30 seconds, once. That attempt is not sent again until the next sync, sign-out, or clear. The queue continues. A download page that has already arrived stays. The page that did not finish leaves the download unfinished, and local changes are still uploaded. The flush therefore fails, and the user stays signed in, instead of sign-out waiting inside the flush.

Preference edits are not a separate request. They are marked dirty and travel in the next queued sync. A download that started before the edit cannot write `localStorage` once the record is dirty, and the push sends the dirty values rather than the download. If the server rejects that push because its row is newer, a clean client takes the server row. A dirty client keeps the local edit and advances `updatedAt` to the server time. The following push is then judged against that time, and it can replace the server row. Two devices still agree on the last push the server accepted. A device cannot roll its own newer edit back to the download that it already had in flight.

Deletions travel in the same queued `POST` as creates. `DELETE /api/sync` still deletes one text or one lookup and writes the same tombstone, but the app does not call it. A pull that has already passed its epoch check can still insert a row. The tombstone written for that deletion makes the next pull skip the row, and the push removes the row on the server. There is no separate deletion for preferences. Deleting the last history row for a lemma and sentence writes a tombstone for that context. Import can write tombstones for contexts too.

Two devices converge on tombstones and on titles. The content of an existing id is still not merged. For preferences, the last push the server accepted wins. A client that has not seen the current server time cannot overwrite it.

Another tab on this browser reloads its texts and history after a sync, an import, a save, a deletion, or a clear in this tab. It stops showing a text that this browser no longer holds. Two devices that are both open do not send changes to each other until one of them syncs.

## Auth lifecycle

```text
signed out  --OAuth-->  session
                         |
                         +-- guest DB has rows --> prompt (sync held)
                         |     bring: copy into user DB (skip existing ids), clear guest texts/lookups/contexts, sync
                         |     discard: wipe guest DB (including its definition cache), sync
                         |     cancel: drop in-flight account sync, sign out, leave guest DB and the local account DB
                         |
                         +-- no guest rows --> sync
                         |
signed in --sign out--> flush on the queue; if the flush fails, or parked rows remain, stay signed in
                       if it succeeds, wipe user DB, signOut
signed in --clear data--> stop in-flight sync from applying,
                          DELETE /api/account/data in one transaction
                          (fresh session only),
                          wipe user DB, reset preferences to defaults, stay signed in
signed in --close account--> deleteUser first (cascade); wipe user DB and reset preferences only after that succeeds
```

Cancel on the guest prompt advances the epoch, so a pull or a push that is already in flight does not apply. Cancel then signs out and leaves both databases in place. It does not upload. Unsynced rows left from an earlier session on this browser stay in the local account database. The next sign-in of that account opens that database and syncs. Cancel restores the snapshot of the preference that was taken when that dialog opened, so the guest language is the one from before the prompt.

Sign out flushes on the queue, and tries once more if rows were written during the flush. Each flush keeps going, up to five passes, when a pass stops only because it hit the 20-round cap. If the upload fails, if it does not finish within 30 seconds, if rows are still unsynced, or if a row is parked because the server refused it, the session and the local account database stay. If the flush succeeds, the local account database is wiped and then the session ends. Sign-out restores the guest record. The first time this browser has none, that record is a clean copy of the account’s language and highlighting, and the next sign-in does not upload it. A lookup that started while the user was signed in writes into the database that was captured at the click. It does not write into the guest database after sign-out. If the epoch has moved for a flush or a teardown, that write is dropped instead of being put back after the wipe.

Switching texts clears the definition on screen and resets the reader to page 0 before the new page is shown. A definition that arrives after that switch, or after a newer lookup has started, is dropped. A found history row is still stored when the captured database is still the right one to write. A miss is not stored.

Bringing guest data in copies texts, lookups, and contexts. It does not copy definitions or `localStorage`. The same id with the same body is skipped. The same id with a different body is saved under a new id, and the note says so. The merge aborts before copying any row if a text is over the character cap, if the merge would pass 20 MiB, or if it would pass the cap of 10,000 lookups or contexts. In that failure the guest database is left intact. On success, the guest texts, lookups, and contexts that were copied, skipped, or saved under a new id are cleared. Guest definitions stay in `glossamer-guest`.

Close account calls `deleteUser()` first. There is still no password, and the existing confirmation is the extra click. That deletion is accepted only while the session is younger than 10 minutes. After that, Better Auth refuses it, and the error message asks the user to sign in again, then retry. Clear data uses the same freshness rule. A session older than 10 minutes gets the same “sign in again” note, and nothing is deleted. Foreign keys cascade, so server rows go with the user. The local account database is wiped only after that succeeds, and that account’s preference record returns to the defaults (clean, with no server time). Sign-out then restores the guest record. If that deletion fails, the local copy, the session, and the account preference record stay.

Clear data while signed in deletes the app rows on the server in one transaction (texts, lookups, contexts, preferences, and tombstones together), and then deletes the local account database. Other devices that already downloaded those rows are not told to delete them, because the tombstones go with the wipe. If the server deletion fails, if the session is not fresh, or if the request does not finish within 30 seconds, the local database and that account’s preference record stay. Clear data does not delete the Better Auth user, the sessions, or the OAuth account row. An in-flight sync does not apply after Clear data starts. On success that account’s preference record is reset to the defaults and marked clean, so the next sync does not recreate the deleted row. Clear data while signed out resets the guest record after wiping the guest database.

Reloading the page while the same user is signed in does not jump the reader back to the newest text. A change of user does.

## Import

`importGuestData` checks `version === 1`. Then, in one transaction, it clears texts, lookups, contexts, and tombstones, and inserts the file. Definitions are untouched. The whole import fails before the transaction if one text is over the per-text cap, if the total is over 20 MiB, or if the file would pass the cap of 10,000 lookups or contexts. The note names that limit and says nothing was imported, so the passages, history, and context sentences already stored stay. The user decides what to remove. Invalid ids, bad statuses, and empty required fields are skipped and named in the result. Lookup and context ids that are not valid ids are refused. They are not truncated. Valid texts keep their ids and are stored with `synced_at: ""`. Preferences in the file become a dirty edit of the active owner (language, label, and highlighting, each shortened to its maximum length). They keep the `updatedAt` that this browser last accepted for that owner. A signed-in import is pushed by the sync that follows. A guest import stays on the guest record, and the next sign-in does not upload it.

While the user is signed in, import asks first. The confirmation says the file replaces the account’s texts, lookups, and contexts. On confirm, the client reads the current server ids without writing them into the database that the import is about to replace. It loads the file, and writes a tombstone for every server id of that kind that the file did not keep. The following sync pushes those tombstones and the file’s rows. The same id is accepted only when the body matches what the server already stored. A different body is parked, and the note does not say the account was replaced. A title-only difference is not a conflict. After a failed upload, the note says the sync did not finish, instead of claiming the replacement.

## Wiktapi proxy

`fetchTrimmedWord` waits for a token bucket that is local to this process, then `GET {WIKTAPI_BASE_URL}/v1/en/word/{encodeURIComponent(word)}` with an optional `?lang=`. The base URL comes from the environment and must be an absolute URL without a trailing slash. The word is a single encoded path segment, so it cannot introduce extra path segments. `lang` is passed through as a query parameter. The define route does not check `lang` against the language list. Any is the only special case: a blank value or `?` omits `lang`. The route answers HTTP 400, and does not take a token, for an empty word, for a word longer than 500 code points, or for a language code other than Any that is longer than 32 code points.

Outbound calls to Wiktapi share that token bucket. `/api/define` and `/api/languages` are also capped on the way in, per client address, on that isolate. Neither cap is global across serverless isolates. How those layers combine with the Vercel Firewall rule is under [Rate limiting](#rate-limiting). A caller can still use the deployment as an open proxy for word lookups in the English Wiktionary. The queues, the number of warm isolates, and Wiktapi itself bound that use. An abort at the deadline is a 504. An abort that the caller requested is not reported as a timeout.

The upstream fetch uses `redirect: "error"` and stops reading at `WIKTAPI_MAX_BODY_BYTES` (8 MiB). A redirect, a body over that cap, a timeout, or malformed JSON becomes an error response with `Cache-Control: no-store`. A timeout is 504. The others are 502. This cap applies only to the server’s fetches from Wiktapi. Sync downloads are not limited to 8 MiB.

`trimWordResponse` keeps part of speech, language, and senses (raw glosses if present, otherwise glosses; tags; `form_of`; `alt_of`; links; examples), plus IPA, rhymes, and forms. It drops forms tagged `table-tags`, `inflection-template`, or `class`. It drops anything else in the upstream JSON, such as categories and translations. If `lang` was requested, entries whose `lang_code` differs are dropped. A 404 from Wiktapi becomes `{ entries: [] }` and HTTP 404 from this app, with `Cache-Control: no-store`. A request that does not finish within `LOOKUP_FETCH_TIMEOUT_MS` becomes HTTP 504 with `Cache-Control: no-store`, and is not retried. A malformed or oversized body becomes HTTP 502. An upstream 429 is passed through. Other upstream 5xx responses become 502. Other 4xx responses are forwarded. Successful definitions use `Cache-Control: public, s-maxage=86400, stale-while-revalidate=604800`.

`/api/languages` keeps a copy in this process for `LANGUAGE_LIST_TTL_MS` (24 hours). Serving that copy takes no token. One refresh in flight takes one token from the same bucket as define, and other callers wait for that refresh. A failed refresh keeps the previous list. With no previous list, the Wiktapi error is returned. The list keeps a code when the code matches a conservative pattern for Latin tags, has at least one entry, and is not `unknown`, `mul`, `mult`, `inter`, or `conv`. Labels come from a small override table, then from `Intl.DisplayNames`, then from the Wiktapi name if that name looks like Latin text, and otherwise from the code itself.

## Rendering and page model

`paginateText` splits the text on `Intl.Segmenter` sentences and packs those sentences into pages of about 5,000 code points. Each page starts where the previous page ended, so a gap between sentences, including a blank line, stays on one of the two pages. Offsets are absolute positions in the full text. A sentence longer than 5,000 code points is split on whitespace anyway, and that split never cuts a surrogate pair. `segmentWords` tokenises the current page in the language of the text (`und` when the language is Any). If `Segmenter` is missing, it falls back to a regex for Unicode letters. `lang` and `dir` are set on the page. `dir` is `rtl` for a fixed set of language codes: Arabic, Hebrew, Persian, Urdu, Yiddish, Pashto, Sindhi, Uyghur, Dhivehi, Central Kurdish, and Syriac. `data-script` selects a set of fonts that the app hosts itself (Literata for Latin, Cyrillic, and Greek; Noto for Arabic, Hebrew, Devanagari, and Thai). CJK uses fonts that are already on the device.

The reader attaches one click handler. It reads `data-word` and `data-start` from the button. `data-start` is an offset into the page, added to the page’s absolute start. Highlighting folds case in the language of the text.

## Call graphs

### Page load

The document renders the header, with the mark spinning, and no sentence. The sentence waits 200ms, then shows “Checking for saved texts…” if the shell is still up. If a local text is found, or a download page lists one, that line changes to “Loading saved texts…”. A load that finishes within 200ms shows neither line. Neither line is in the server HTML.

```mermaid
flowchart TD
  page["page.tsx Home"] --> shell["AppShell"]
  shell --> blank["header only, no sentence"]
  blank --> check["still up after 200ms: Checking for saved texts…"]
  check --> session["useSession"]
  session --> authGet["GET /api/auth/get-session"]
  shell --> langs["useLanguages"]
  langs --> langRoute["GET /api/languages"]
  langRoute --> fetchLang["fetchLanguageOptions"]
  fetchLang --> cached{"list fresh in this process?"}
  cached -->|yes| langHit["return it, no token"]
  cached -->|no| slot["one refresh, one token"]
  slot --> wiktLang["GET Wiktapi /v1/languages"]
  shell --> setUser["setDbUser(session user id or null)"]
  setUser --> listTexts["listTexts"]
  listTexts --> idb[("IndexedDB getDb")]
  listTexts -->|one or more rows| loading["Loading saved texts…"]
  listTexts -->|no rows| holdCheck["stay on Checking"]
  shell --> prefs["readPreferences"]
  prefs --> ls[("localStorage")]
  shell -->|"signed in, no guest prompt"| sync["performSync → runAccountSync"]
  sync -->|a page lists texts| loading
  shell -->|"just signed in, guest rows exist"| prompt["SignInSyncDialog"]
  loading --> ready["setReady, show the app"]
  holdCheck --> ready
  prompt --> ready
```

### Paste a text

```mermaid
flowchart TD
  form["handleSubmit"] --> cap{"content ≤ 20_000 code points?"}
  cap -->|no| err["form error"]
  cap -->|yes| save["saveText"]
  save --> quota{"local total ≤ 20 MiB?"}
  quota -->|no| err
  quota -->|yes| put["texts.put"]
  put --> idb[("IndexedDB")]
  form --> pref["editPreferences (dirty)"]
  pref --> ls[("localStorage")]
  form -->|"signed in"| sync["performSync → runAccountSync"]
```

### Click a word

```mermaid
flowchart TD
  click["ReaderPage click"] --> word["handleWordClick"]
  word --> sentence["contextSentenceForOffset"]
  word --> run["runLookup"]
  run --> norm["normaliseHeadwords"]
  norm --> hit["fetchFirstHit"]
  hit --> define["fetchDefine"]
  define --> mem{"session cache?"}
  mem -->|hit| doneCache["return cached JSON"]
  mem -->|miss| idb{"IndexedDB definitions?"}
  idb -->|hit| doneCache
  idb -->|miss| api["GET /api/define"]
  api --> route["define route"]
  route --> fetchWord["fetchTrimmedWord"]
  fetchWord --> slot["acquireWiktapiSlot"]
  fetchWord --> wikt["GET Wiktapi /v1/en/word/…"]
  wikt --> trim["trimWordResponse"]
  define -->|"entries non-empty"| putDef["putDefinition + LRU evict"]
  run --> follow{"single form-of chain, depth < 3?"}
  follow -->|yes| hit
  follow -->|several| links["pending lemma links"]
  run -->|found| rec["recordLookup"]
  rec --> addL["addLookup"]
  rec --> addC["addContextIfNew if lemma settled"]
  rec --> persist["requestPersistentStorage"]
  rec -->|"signed in"| sync["performSync"]
  run -->|"not_found or error"| showMiss["show it, write nothing"]
  links --> open["handleOpenLemma → openLemmaLink → recordLookup"]
```

`handleRetry`, `handleTryAlternative`, and `handleWordSearch` all enter at `runLookup`, and then at `recordLookup` when the word is found. An error or a miss skips `recordLookup`. `handleSelectHistory` calls `reopenHistoryLookup` and does not call `recordLookup`. A stored `not_found` row that is now found is updated in place.

### Account sync

```mermaid
flowchart TD
  run["runAccountSync"] --> pull["GET /api/sync, page until each kind is done"]
  pull --> auth["getSessionUserId"]
  auth -->|missing| u401["401"]
  auth --> db[("Postgres: preferences, texts, lookups, contexts")]
  pull --> overwrite["clean local prefs take the server row"]
  pull --> tombs["apply tombstones, skip those ids"]
  tombs --> missing["putMissingRows: insert ids absent locally"]
  missing --> titles["copy clean titles, then disambiguate"]
  titles --> push["POST creates, tombstones, title updates, text replacements"]
  push --> prefsW["upsert preferences when dirty"]
  push --> insT["insert texts, or update title only"]
  push --> insL["insert lookups, on conflict do nothing"]
  push --> insC["insert contexts, or settle on the existing sentence"]
  push --> delT["delete live row and store tombstone"]
  push --> mark["mark accepted ids synced_at"]
  mark --> more{"accepted any and unsynced remain and round < 20?"}
  more -->|yes| push
```

### Delete, export, import

```mermaid
flowchart TD
  rmText["confirmRemoveActiveText"] --> delLocal["deleteText and tombstone"]
  rmHist["handleDeleteHistory"] --> delL["deleteLookup and tombstone"]
  delLocal --> syncDel["queued sync pushes the tombstone"]
  delL --> syncDel
  exp["handleExport"] --> dump["exportGuestData: active DB + localStorage prefs"]
  imp["handleImportFile"] --> ask{"signed in?"}
  ask -->|no| replace["importGuestData replaces local stores"]
  ask -->|yes| confirm["confirm replace"]
  confirm --> catalog["GET ids, do not write them"]
  catalog --> replace
  replace --> tomb["tombstone server ids missing from the file"]
  tomb --> sync["runAccountSync"]
  clearOut["Clear data, signed out"] --> guestWipe["clearGuestDatabase"]
  clearIn["Clear data, signed in"] --> apiDel["DELETE /api/account/data"]
  apiDel --> userWipe["clearActiveDatabase"]
  close["Close account"] --> delUser["deleteUser → Better Auth, cascade"]
  delUser --> userWipe2["clearActiveDatabase"]
```

## Rate limiting

Limits sit in three places. The [Vercel Firewall](#vercel-firewall) has one Hobby rule, shared across the deployment. This app has token buckets that live in the process, one per serverless isolate. Better Auth has its own limiter on `/api/auth/*`, also per isolate. The numbers are in the [Configuration](#configuration) table (`SYNC_INBOUND_*`, `DEFINE_INBOUND_*`, `WIKTAPI_RATE_*`).

### Inbound (this app)

`/api/sync` is capped per signed-in user at a burst of 100 and 120 per minute (`SYNC_INBOUND_*`). `/api/define` and `/api/languages` are capped per client address at a burst of 30 and 60 per minute (`DEFINE_INBOUND_*`). The client key is the first `x-forwarded-for` hop, otherwise `x-real-ip`, otherwise `local` (`src/lib/server/inboundLimit.ts`). Both limits are token buckets keyed in the process. Each serverless isolate has its own map, so a client that reaches several warm isolates can exceed the nominal rate. A refused request is HTTP 429 and does not reach the handler body.

### Outbound (Wiktapi)

Before a Wiktapi fetch, `acquireWiktapiSlot` takes a token that is local to this process (`src/lib/wiktapi/rateLimit.ts`). The bucket starts with 8 tokens and refills at 30 per minute, up to 8. The wait queue is also 8 deep. A ninth caller is refused at once. A caller that was admitted waits at most 5 seconds from the moment it asked, including time it already spent in the queue, and then gets 429. That wait is not a retry. Callers on one Node process share the bucket. Each isolate has its own. A hit in the language-list cache takes no token. One refresh in flight takes one token, and other callers wait for that refresh. This limit is shared by every client on that isolate. It is not per address. It is a courtesy to the upstream host, and it is independent of the inbound layers. Under load the bucket can answer 429 even when the inbound limit still allows the request.

### Auth

Better Auth’s own limiter on `/api/auth/*` is held in memory, per isolate. It is not shared across isolates, and this repo does not configure it beyond Better Auth’s defaults.

### Vercel Firewall

The Hobby plan allows one rate-limit rule in the firewall. It is set on the project’s Firewall page, not in the repo. Add New → Rule. The rows under the description box are what is saved: name `lookups`, Request Path equals `/api/define` or Request Path equals `/api/languages`, then Rate Limit, a fixed window, 120 requests per 60 seconds per IP address, and the follow-up action Too Many Requests (429). Save Rule, then Review Changes and Publish. That is the only rate-limit rule Hobby allows. This rule was first set at 60 requests, matching `DEFINE_INBOUND_PER_MINUTE`. The figure 120 had been chosen for a second rule on `/api/sync`. With no room for a second rule, this one was raised to 120, and `/api/sync` stays on the in-app limit per user only.

That firewall rule is the only limit on define and languages that is global across isolates. It allows 120 requests per 60 seconds per IP. The in-app inbound bucket still applies on each isolate (a burst of 30, and 60 per minute). It can refuse a rapid series of requests on one isolate before the firewall window fills. Together they limit a public caller. The firewall caps sustained traffic per IP across the deployment. The in-app inbound bucket caps a burst on one isolate. The outbound Wiktapi bucket caps how often this process calls the upstream host, no matter how many clients are calling in.

## Reviewer notes

These are behaviors of the current code that are easy to miss from the product description alone.

**Personal text is stored in full when sync is on.** A signed-in user’s passages, clicked words, and surrounding sentences are in IndexedDB and in Postgres. Export writes that same material to a JSON file that the user downloads. Importing while signed in uploads it.

**History rows and context rows are capped, and a download is paged.** Each user can store 10,000 lookup rows and 10,000 context rows. A new row past that is refused in the browser, and again by a Postgres trigger. Older rows are not deleted to make room. The note tells the user to remove a history row. If either cap would be passed, the import is refused as a whole, and so is bringing guest rows in. The import note says nothing was imported and the rows already stored stay. Each context sentence is still cut to 300 code points, and each history sentence to 600. Tombstones are kept up to 30,000 per user. Past that, the oldest is dropped and that id can be created again. `GET /api/sync` returns pages of 500. The client keeps asking until every kind, including tombstones, is finished. A page does not delete local rows that it omitted. A download that stops midway therefore does not wipe the library, and the rows that are still waiting to upload are still uploaded. An upload asks about tombstones for the ids in that request, not for the whole table.

**Ids are chosen by the client.** The server accepts an id of 1–64 ASCII letters, digits, `_`, or `-`, for the session’s own user. It does not accept another user’s rows, because `user_id` is taken from the session, not from the body. Pull pages are ordered with the collation `"C"`, which matches JavaScript’s ordering for that alphabet.

**Content is inserted once.** A second push does not change a text body, a lookup’s surface or sentence, or a context sentence. If the same id arrives with a different body, the server rejects it as a conflict, and the client parks the row instead of marking it synced. Titles do update. Editing a synced passage, or its language, does not rewrite that id. This device replaces it with a new id, and the server applies the tombstone and the insert in one transaction. A lookup may change in one case. An id that is already stored can go from `not_found` to `found`, with the lemma and the chain filled in. New misses are not inserted. The same context sentence is stored once. The duplicate id is dropped, and the existing id is kept. Tombstones are how deletions travel, including to another device on its next sync. Deleting the last history row for a sentence removes that context. Removing a text does not. A pull that had already passed its epoch check can insert a row once. The tombstone stops the next pull from inserting it.

**A refused row leaves the queue.** Quota failures, the caps on history and context, and length failures are the limit errors. Other refusals, including a body conflict, are parked on the row, named in a note, and left out of the next batch until the user deletes the row or tries again. They do not block later ids, and they are not described as a size limit. Sign out will not discard them. If any parked row remains after the flush, the session stays.

**Each owner has a preference record.** The active key is `glossamer.preferences`. The guest and each account have a saved key. Sign-in loads that account’s record, or a clean default when this browser has none. A dirty guest edit stays on the guest key and is not pushed. A stored record with no `ownerId` is kept for the guest. Sign-out restores the guest record. The first sign-out copies the account language and highlighting into a clean guest record. Clear data and close account reset that owner’s record to Any and highlighting on. A clean default is not pushed, so Clear data does not recreate the server row. Cancel sign-in puts back the guest snapshot from when the prompt opened.

**Cancel sign-in keeps the local account copy.** It signs out without uploading and without deleting that database. Unsynced rows from an earlier session on this browser stay for the next sign-in of that account. Sign out still uploads first. If the flush fails, the session stays, and the local rows stay with it. An in-flight sync does not apply after cancel, sign-out, clear, or close account. A lookup that finishes after sign-out is not written into the guest database.

**Signed-in import replaces the account after confirmation.** An id that is in the file and absent from the server is created. An id that is on the server and absent from the file gets a tombstone. The same id does not change server content. A different body is parked, rather than treated as saved. The note says the account was replaced only when that upload finished without a parked row and without a download failure. Guest import replaces only this browser’s copy.

**A miss is not cached, and it is not written to history.** The session cache and the public cache do not store an empty definition. Try again fetches once, and submitting the word again fetches once. A click in the text, a header search, and “Try another form” write a row only when the word is found. A `not_found` row that is already stored is still listed, and clicking it fetches again. A hit updates that row from `not_found` to `found`. A define request that runs out of time shows an error, stores nothing, and does not call Wiktapi again until the user retries.

**The guest cache of definitions and the account cache are separate.** A merge does not copy them. They are rebuilt on demand, and they can be evicted by the [LRU](glossary.md#lru) rule. Texts, lookups, and contexts are not evicted to make room.

**OAuth provider token columns stay null.** Better Auth’s `account` table still has `access_token`, `refresh_token`, and `id_token`. The hooks for create and update write null, and a migration clears rows that already had a token. Session `ip_address` and `user_agent` are still stored. Closing the account cascades from `user` and removes the account row. Clear data does not.

**Dictionary content is untrusted text, and it is rendered as text.** Trimmed glosses, and the user’s own passage, go through React children. They are not injected as HTML. A hostile Wiktapi response can still put arbitrary strings on screen and into IndexedDB. The server stops reading that response at 8 MiB, and the local cache of definitions is still capped at 100 MB.

**No path in the app sends the passage to Wiktapi.** Only individual headwords are requested, and only from the server. If `WIKTAPI_BASE_URL` were compromised or replaced, those headwords, and the fetch of the language list, would go to that host instead.
