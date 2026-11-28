# Glossamer

Glossamer is a single-page reading app. The user pastes a passage, picks the language of that passage, and clicks a word to see its English Wiktionary definition beside the text. Definitions come from Alex Lichter’s hosted [Wiktapi](https://api.wiktapi.dev) (`GET /v1/en/word/…`), which serves Wiktionary data processed by [Kaikki](glossary.md#kaikki). The browser never calls Wiktapi itself. It calls this app’s route handlers, which fetch, trim, and cache the response.

The app works without an account. Guests keep texts, lookup history, [context sentences](glossary.md#context-sentence), and a definition cache in [IndexedDB](glossary.md#indexeddb). Signing in with GitHub or Google turns on account storage: those rows (not the definition cache) are copied to [Neon](glossary.md#neon) Postgres and restored on another device. There is no separate “[sync](glossary.md#sync) on/off” switch. A session means the account is the store.

This document describes the code as it runs, including limits, failure modes, and places where data can be lost, resurrected, or left inconsistent. It is meant to be enough for a reviewer to see what the system can do.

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

- Next.js App Router (`next` 16), one UI route: `src/app/page.tsx` renders `AppShell`. `AppShell` is the composition root: `useLibrary`, `useLookup`, and `useAccount` own library, definitions, and account flows; header, definitions column, reader column, and dialogs live under `src/components/app/`.
- Postgres on Neon via [Drizzle](glossary.md#drizzle) (`src/lib/server/postgres.ts`). The [pooled](glossary.md#pool) `DATABASE_URL` is used for app traffic. `sslmode` is always rewritten to `verify-full`, including when the URL says `disable` or `allow`.
- Auth is [Better Auth](glossary.md#better-auth) with the Drizzle adapter, [OAuth](glossary.md#oauth) only (`src/lib/auth.ts`). GitHub and Google are registered only when both the client id and secret are set. There is no email/password provider in the auth config. `user.deleteUser` is enabled and succeeds only while the session is younger than `SESSION_FRESH_AGE_SECONDS` (10 minutes). Sessions are Better Auth cookies (`nextCookies()`). In production the process refuses to boot unless `BETTER_AUTH_URL` starts with `https://`.
- Browser storage is [Dexie](glossary.md#dexie)/IndexedDB (`src/lib/db/schema.ts`) plus one [`localStorage`](glossary.md#localstorage) key for preferences.

There is no `middleware.ts`. Document requests go through `src/proxy.ts`, which sets the per-request [CSP](glossary.md#csp) [nonce](glossary.md#nonce); it does not enforce auth. Route handlers enforce auth themselves, or they do not.

| Route | Auth | What it does |
| --- | --- | --- |
| `GET /api/define?word&lang` | None | Proxies one word lookup to Wiktapi and returns a trimmed JSON body. |
| `GET /api/languages` | None | Proxies the Wiktapi language list. A list this process already holds is served without another upstream request. |
| `GET/POST /api/auth/[...all]` | Better Auth | OAuth start, callback, session, sign-out, delete-user. |
| `GET /api/sync` | Session | Returns one page of this user’s preferences, texts, lookups, contexts, and [tombstones](glossary.md#tombstone). The client asks for the next page until every kind is done. [`Cache-Control`](glossary.md#cache-control) is `private, no-store`. |
| `POST /api/sync` | Session | Upserts preferences when the client’s `updatedAt` is not older than the server row; inserts texts, lookups, and contexts. `Cache-Control` is `private, no-store`. |
| `DELETE /api/sync?kind&id` | Session | Deletes one text or one lookup for this user. A missing or overlong id, or a kind other than text or lookup, is 400 and writes nothing. `Cache-Control` is `private, no-store`. |
| `DELETE /api/account/data` | [Fresh session](glossary.md#fresh-session) | Deletes this user’s app rows. Does not delete the auth user. Refused unless the session is younger than `SESSION_FRESH_AGE_SECONDS`. `Cache-Control` is `private, no-store`. |

Mutating app routes read the Better Auth session from the incoming request headers. Every Postgres query on app tables includes `user_id = session user`. The app does not add its own [CSRF](glossary.md#csrf) token. `POST /api/sync`, `DELETE /api/sync`, and `DELETE /api/account/data` reject a request whose [`Origin`](glossary.md#origin) header is present and is neither the request URL nor `BETTER_AUTH_URL`. A missing `Origin` is allowed. State-changing fetches are same-origin `fetch` calls that send the session cookie (`credentials` default is `same-origin`). A sync upload larger than `SYNC_MAX_BODY_BYTES` is refused before it is parsed.

Inbound and outbound rate limits, including the Vercel Firewall rule and Better Auth’s limiter, are described under [Rate limiting](#rate-limiting).

Every response sends `Content-Security-Policy: frame-ancestors 'none'`, `X-Frame-Options: DENY`, `X-Content-Type-Options:` [`nosniff`](glossary.md#nosniff), `Referrer-Policy: no-referrer`, and `Permissions-Policy: camera=(), microphone=(), geolocation=()`. Document responses also get a nonce CSP from `src/proxy.ts` (`default-src 'self'`, nonce scripts with [`strict-dynamic`](glossary.md#strict-dynamic), `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`). The home route sets `instant = false` and waits for the request so that nonce can be applied; it is not [prerendered](glossary.md#prerender). Development adds `'unsafe-eval'` and does not send [`upgrade-insecure-requests`](glossary.md#upgrade-insecure-requests). Production responses also send [`Strict-Transport-Security`](glossary.md#hsts)`: max-age=63072000; includeSubDomains`. A development server does not, so localhost is not pinned to HTTPS.

## What the user can do

Landscape layout puts definitions on the left and the reader on the right. Portrait puts the reader on top and hides definitions until the header toggle or a word click opens them.

The first HTML is the header alone, with the mark spinning. It does not say that texts are loading, because the server cannot see IndexedDB, and a signed-in browser may hold newer rows than the account. A status sentence waits 200ms. If the shell is still up, it says “Checking for saved texts…”, and it changes to “Loading saved texts…” only once a text has been read from this browser’s IndexedDB, or a sync download page has arrived that contains one. A load that finishes within those 200ms shows neither sentence. A library with no texts stays on the checking line until the shell is replaced by the app. The shell stays up through the session check and the local list. When this load is treated as a new sign-in and there is nothing to ask about guest rows, it also stays up through the sync that follows. Once the app is showing, the same mark spins during a lookup, while the session or the language list is still loading, while a provider sign-in request is in flight, while log-out is in progress, and while the guest-data choice is copying, discarding, or cancelling.

**Add a text.** The user searches the Wiktapi language list (plus a synthetic “Any | ?”), pastes a passage, and optionally types a title. Submit refuses a passage longer than 20,000 Unicode [code points](glossary.md#code-point) (not [UTF-16](glossary.md#utf-16) units), writes the text locally when it fits, then, if signed in, syncs. The reader shows one page at a time.

**Edit a text.** The Edit text button opens that same form, already filled in. Saving an unchanged draft does nothing. A title-only change keeps the id and, once the row has been synced, is [pushed](glossary.md#push) as a title update. A body or language change on a row that has not been synced yet is written over that same id. A body or language change on a synced row is one local transaction: the old row is deleted, an unsynced tombstone is written, and a new id is stored with `replaces_id` pointing at the old one. The next sync sends that pair as `textReplacements`. The server writes a tombstone for the old id and inserts the new text in one Postgres transaction, so the account does not drop the old passage unless the new one is stored. If that transaction rolls back, the account still has the old text and this device keeps the edit for a retry. Lookup history stays with the language, not the text id.

**Read and look up.** Each word-like token is a button. A click resolves the word against Wiktionary and shows the entry. A hit appends a history row for that language. A miss is shown and is not stored. The history list is the default definitions view. Clicking a history row redisplays it and does not add a row. A trash control deletes that history row. The Highlight item in the menu marks every case-insensitive match of the last clicked [surface](glossary.md#surface) on the current page. A header search looks up a typed word in the open text’s language, with an empty context sentence. A search that misses is not stored either.

**Account.** Log in is GitHub and/or Google, whichever credentials exist. The header mark spins from the click until the browser leaves this page. If the provider request throws, returns an error, or does not include a redirect URL, the mark stops and the dialog says sign-in could not be started. It spins again while log-out uploads pending rows and ends the session. The login dialog says that logging in starts saving texts, lookup history, and context sentences to the account. If this browser still has guest rows, a second dialog offers: bring them into the account, discard them, or cancel (sign out and leave the guest rows alone). Log out uploads pending rows, deletes the local account database, and signs out. If that upload fails, or if rows were refused and [parked](glossary.md#parked-row), the session stays and the local rows stay. Remote rows stay. Menu → Clear data wipes the guest database when logged out, or account app data (server and this browser) when logged in, and leaves the login in place. Clear data while signed in is accepted only while the session is younger than 10 minutes, and copies already stored on other devices stay there. Either way, language returns to Any and highlighting returns to on, and that default is not uploaded until the user changes it. Menu → Close account deletes the Better Auth user first; this browser’s account database is wiped only after that succeeds, and the language slot returns to the defaults so a new account on this browser is not seeded from the closed one. When the user is deleted, foreign keys [cascade](glossary.md#cascade), so preferences, texts, lookups, and contexts go with the user. Log out keeps the last language so the guest session stays usable.

**Export / import.** Export downloads the active database (guest or account) plus preferences as JSON. Import replaces texts, lookups, and contexts in the active database. When the user is signed in, a confirmation says that import replaces the account, and that any row absent from the file is deleted. Guest import does not ask.

Info and legal copy live in the reader panel (`AppShell`). Dictionary text is rendered as React text nodes. The app does not use `dangerouslySetInnerHTML`. External links use `target="_blank"` and `rel="noreferrer"`.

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
| `SYNC_FETCH_TIMEOUT_MS` | 30,000 | One sync page, sync upload, or account-data deletion. Not sent again until the next sync, logout, or clear. |
| `WIKTAPI_RATE_PER_MINUTE` | 30 | Refill rate of the outbound [token bucket](glossary.md#token-bucket). |
| `WIKTAPI_RATE_BURST` | 8 | Bucket capacity and the deepest queue. A further caller is refused immediately. |
| `WIKTAPI_RATE_WAIT_MS` | 5,000 | Max wait for a token before HTTP 429, measured from the call. |
| `WIKTAPI_MAX_BODY_BYTES` | 8 MiB | Largest Wiktapi body this server will buffer. |
| `LANGUAGE_LIST_TTL_MS` | 86,400,000 | How long this process reuses a language list without taking a token. |
| `DEFINITION_SCHEMA_VERSION` | 1 | Stale cached entries are dropped and refetched. |
| `LOOKUP_STRIP_DIACRITICS_LANGS` | `ang`, `la` | Also try the [headword](glossary.md#headword) with [diacritics](glossary.md#diacritic) removed. |
| `LOOKUP_ETH_TO_THORN_LANG` | `ang` | Also try lowercase eth rewritten to thorn. History still stores the clicked spelling. |

The per-user text quota is an estimate: `(char_length(title) + language + language_label + content) * 2`, compared with 20 MiB. It is not the byte size of the UTF-8 string. Before a new text id is summed, the trigger takes a per-user [advisory lock](glossary.md#advisory-lock) and holds it until the transaction ends, so two inserts cannot both pass the check. An id that already exists skips the lock and the sum. Lookup history and context sentences use the same kind of lock, then a row count. Past 10,000 of either kind, the new row is refused and older rows stay. Tombstones use lock class 4. Past 30,000, the oldest tombstone for that user is deleted and the new id is stored. An id that already has a tombstone does not evict another.

## Data model

### Browser

`localStorage["glossamer.preferences"]` holds `{ language, languageLabel, highlighting, updatedAt,` [`dirty`](glossary.md#dirty) `}`. It is one key for the whole origin. It is not partitioned by user id. Defaults are language `?` (“Any”), highlighting on, `dirty: false`, and `updatedAt: null`. `updatedAt` is the server time this browser last accepted. A user edit sets `dirty` and leaves `updatedAt` unchanged. Reads during [SSR](glossary.md#ssr) return the defaults so the server-rendered page does not depend on `localStorage`.

The paste form’s `draftLanguage` and `draftLanguageLabel` are form state. A sync does not overwrite them while the form is open. Choosing a language (click or Enter) or submitting the form writes the preference. A language search that has a single hit highlights that row and does not write the preference.

IndexedDB database name:

- logged out: `glossamer-guest`
- logged in: `glossamer-user-{betterAuthUserId}`

`setDbUser` switches which database `getDb()` returns. Stores:

| Store | Contents | Evicted automatically? |
| --- | --- | --- |
| `texts` | `id`, `title`, `language`, `languageLabel`, `content`, `created_at`, `synced_at`, `title_dirty` (absent means false), `replaces_id` when this unsynced row replaces a synced text | No. Insert rejected over the per-text and total caps. |
| `deletions` | `kind` (`text` \| `lookup` \| `context`), `id`, `deleted_at`, `synced_at` | No. Kept. |
| `lookups` | `id`, `language`, `edition`, `surface`, `sentence`, `lemma`, `chain` (page titles shown; absent on old rows), `status` (`found` \| `not_found`), `looked_up_at`, `synced_at`, `found_dirty` when a synced miss became a hit | No. A new row past 10,000 is refused. |
| `contexts` | `id`, `language`, `lemma`, `sentence`, `created_at`, `synced_at`. Unique on language + lemma + sentence. `sync_error` when the server refused the row. | No. A new row past 10,000 is refused. |
| `definitions` | Key `[edition, language, headword]`, trimmed JSON, timestamps, `schema_version` | Yes. LRU above 100 MB. Never synced. |

`synced_at` is `""` until the server accepts the row. A refused text, lookup, or context keeps `sync_error` and is not sent again until that code is cleared. Ids are `crypto.randomUUID()` for rows the app creates. Import and sync accept an id only when it is 1–64 characters of ASCII letters, digits, `_`, or `-`. A lookup the app inserts has `status: "found"`. `not_found` stays valid on a row already stored, and import and sync still accept it.

After the first successful recorded lookup, the app calls `navigator.storage.persist()` once per page load (`src/lib/storagePersist.ts`). The browser may still refuse. Guest data can disappear if the browser evicts storage.

### Server

App tables (`src/lib/server/schema/app.ts`), all keyed by the Better Auth user id:

- `preferences` — one row per user. Language, label, highlighting, `updated_at`.
- `deletions` — `(user_id, kind, id)` with `kind` in `text | lookup | context`, plus `deleted_at`. Tombstones are kept. A missing id in a [pull](glossary.md#pull) is not a deletion.
- `texts` — primary key `(user_id, id)`. `CHECK` lengths. `BEFORE INSERT` trigger `texts_enforce_user_quota` takes a per-user advisory lock, then rejects a new id that would pass 20 MiB. Re-insert of an existing id skips the lock and the check.
- `lookups` — primary key `(user_id, id)`. `CHECK` lengths. `chain` is null or at most 12 non-empty elements of at most 500 characters (`glossamer_lookup_chain_ok`, `drizzle/0009_lookup_chain_shape.sql`). `BEFORE INSERT` trigger `lookups_enforce_user_cap` locks per user and rejects a new id past 10,000 rows. Re-insert of an existing id skips that check.
- `contexts` — primary key `(user_id, id)` plus unique `(user_id, language, lemma, sentence)`. `CHECK` lengths. `BEFORE INSERT` trigger `contexts_enforce_user_cap` locks per user and rejects a new id past 10,000 rows. Re-insert of an existing id skips that check.

`ON DELETE CASCADE` from `user.id` removes these rows when the auth user is deleted.

Better Auth’s own tables (`user`, `session`, `account`, `verification`) are in `src/lib/server/schema/auth.ts`. `session` stores `ip_address` and `user_agent`. `account` has columns for OAuth `access_token`, `refresh_token`, and `id_token` because that is Better Auth’s table. Account create and update hooks store null in those three fields, and `drizzle/0008_null_oauth_tokens.sql` clears rows already written. The app never reads them. Closing the account still cascades from `user` and removes the row. Clear data does not.

Definitions are not stored on the server. They can be rebuilt from Wiktapi.

## What leaves the browser

| Destination | When | Payload |
| --- | --- | --- |
| This origin, `/api/define` | Cache miss for a headword | `word`, `lang` (the text’s language code, or `?` for Any). |
| This origin, `/api/languages` | Once per page load | Nothing sensitive. |
| This origin, `/api/sync` | Signed in: load, `online`, after a local write, log out, import | Full text bodies, history rows (surface, sentence, lemma, status), context sentences, language preference. |
| This origin, `/api/account/data` | Clear data while signed in | Session cookie only. |
| Better Auth | Sign-in, sign-out, close account | OAuth redirect. Provider receives Better Auth’s authorization request, not the user’s texts. |
| Wiktapi | Server-side, from the define and languages routes | The looked-up word and optional `lang`. `User-Agent: Glossamer/0.1 (+https://github.com/pjtunstall/glossamer)`. |
| Neon | Server-side | Whatever sync and Better Auth write. |

Source texts and the sentences around clicked words are personal content. They are stored in the browser always, and on the server when the user is signed in and sync succeeds. They are not sent to Wiktapi. Only the individual headword is.

Wiktionary glosses, examples, [IPA](glossary.md#ipa), and inflection forms are shown in the panel and cached in IndexedDB. They are not written to Postgres.

## Lookup behavior

Candidate headwords (`normaliseHeadwords`): the [NFC](glossary.md#nfc) surface, then that string lowercased with the text language ([`segmenterLocale`](glossary.md#segmenter); Any uses the [root locale](glossary.md#root-locale) `und`, not the browser’s locale). For Latin (`la`) and Old English (`ang`), also the same forms with diacritics stripped. For Old English, also lowercase forms with `ð` rewritten to `þ`. The first candidate that returns at least one entry wins. Highlighting and form-of deduplication use the same fold. With language Any (`?`), the define route omits Wiktapi’s `lang` filter and keeps entries for every language. Diacritics are not stripped in that mode, so a Latin or Old English word that Wiktionary indexes without marks can miss when Any is selected.

A hit is followed automatically when every `form_of` and `alt_of` across its entries names a single next word, up to three steps. Several targets become links; the history row’s lemma stays null until the user opens one. Opening a link fetches that word and appends it. It does not auto-follow further; the next targets stay as links, and the lemma recorded for the click is the opened word. If the link fails, the entries already open stay, and the error is shown on that link. If the chain is still a single form-of when depth runs out, that further target stays in `pendingLemmas` as a link. The stored lemma is the last page opened. The history row stores that opened chain, the page titles in order.

Network errors, timeouts, HTTP 429, and a genuine miss are not written to history or to the [session cache](glossary.md#session-cache). The panel shows an error with a Try again button, or the miss with a field for another form. Try again calls `runLookup` again. Try again, and submitting a word from the search or “Try another form”, skip the session cache. “Try another form” displays and highlights the word that was submitted. That word is recorded only when it is found.

`fetchDefine` keeps a session cache for the page lifetime of hits only. An empty 404 is not stored there. `clearDefineCache` runs when the signed-in user id changes. Empty, overlong, and error responses from `/api/define`, including 400, 429, 502, and 504, use `Cache-Control: no-store`. Successful definitions use `Cache-Control: public, s-maxage=86400, stale-while-revalidate=604800`. A define request that does not finish within `LOOKUP_FETCH_TIMEOUT_MS` (20 seconds) fails once. The panel clears “Looking up…”, shows the error and Try again, and writes nothing. The server answers 504 with `no-store`. Try again is the only retry. The Wiktapi token bucket waits at most 5 seconds from the moment the lookup asks for a token, then returns 429. That wait is not a retry. A caller past the burst of 8 is refused immediately and does not join the queue. A word longer than 500 code points, or a language code other than Any longer than 32, is 400 and does not take a token.

Found definitions are written to IndexedDB under the Wiktapi page title (`entry.word`) and also under the headword that was requested, so the next lookup of the clicked surface finds the hit. The session cache is keyed by the requested language and word. IndexedDB still stores hits only.

Context sentence (`contextSentenceForOffset`): the `Intl.Segmenter` sentence containing the click, if it is at most 300 code points; otherwise a 300-code-point window around the word, cut on spaces and never inside a [surrogate pair](glossary.md#surrogate-pair). That string is stored on the history row (clamped to 600). When a lemma is settled, the same string is also stored in `contexts` under `(language, lemma, sentence)` if that triple is new. The triple is a unique index, so two overlapping lookups store one row. An existing database drops the extra copies of that triple, keeping the row with the oldest `created_at` (then the smaller id). A miss gets neither a history row nor a context row. Header search stores an empty sentence when the word is found, and an empty sentence is not inserted into `contexts`.

Clicking a history row does not insert a row. A stored chain is fetched title by title, so a two-step open comes back as the same entries. An older row with no chain still opens: the surface, then the stored lemma, and a direct form-of target when that target is the lemma under the text language’s case fold. A `not_found` row already stored, from an earlier session or an import, is still listed dimmed. Clicking it fetches again. A hit updates that same row to `found`, fills in the lemma and chain, and clears `synced_at`. If the server already had the miss, the next sync updates those fields only. A repeated miss leaves that row as it is and does not add another. A new click in the text, a header search, and “Try another form” append a row only when the word is found. The row’s lemma, if set, loads saved context sentences for display.

Removing a text deletes that text only, and writes a local tombstone in the same transaction whether or not the row had been synced. Lookup history and context sentences for that language stay, including ones from other texts. After the deletion, the reader reloads the library from the database: if another text was open, it stays; if the removed text was open and other texts remain, the last remaining row (`created_at` order) opens; if the library is empty, the paste form opens. Deleting a history row writes a tombstone for that lookup. If no remaining lookup in that language has the same lemma and sentence, the context row is tombstoned in the same transaction. The next sync pushes those tombstones.

## Sync rules

Saving is local-first. The UI writes IndexedDB, then calls `runAccountSync` if there is a session.

1. `GET /api/sync` returns one page of each kind, up to 500 rows, ordered by id with the [collation](glossary.md#collation) `"C"`. Deletions are ordered by kind, then id, the same way. The response says whether that kind is finished and, if not, the last id on the page. The client asks again with that id until texts, lookups, contexts, and deletions have each finished. A page adds the rows it carries. It does not delete a local row that the page left out, even when the page finishes its kind. Only a tombstone listed on the page removes a row. If a later page fails, the pages already applied stay, the download is not finished, and unsynced creates, title updates, and tombstones are still uploaded. Ids are ASCII, so the client’s string comparison matches that order.
2. If the local preference record is clean, server preferences replace it, including `updatedAt`. A dirty local edit is kept.
3. Remote tombstones delete the local row and are stored as already synced. Rows whose `id` is absent locally and not tombstoned are inserted and marked synced. Existing local ids are left unchanged, except a title, which is copied from the server when the local row is not `title_dirty`. Content is not updated.
4. Local titles are disambiguated (`Untitled {language}`, then `" 2"`, `" 3"`, …), synced rows first, ordered by `created_at` then id. A rename sets `title_dirty` and does not clear `synced_at`.
5. Unsynced rows, unsynced tombstones, dirty titles, and text replacements are `POST`ed in batches of 500, at most 20 rounds per sync. If that cap stops the upload while rows are still pending, the client starts another pass, up to five passes. A create whose id is tombstoned locally is not sent. A row with `replaces_id` is not sent as a normal create, and that old id’s tombstone is not sent as a normal deletion, while the new row still exists. They travel together as `textReplacements`. Accepted ids are stamped with the server’s `syncedAt`, and an accepted replacement also marks the old tombstone synced and clears `replaces_id`. A create the server suppresses because a tombstone already exists is deleted locally. An id the server already has is accepted only when the stored body matches. A different body is `conflict`, parked on the row, and not marked synced. Title is not part of that comparison. A refused replacement parks the new row and leaves the tombstone unsynced, so a later try sends the pair again. The old id stays out of ordinary deletions until that new row is gone.

Server insert semantics:

- Preferences are sent only when the local record is dirty. The body includes the `updatedAt` the client last saw. If the server row is newer, the push is rejected. A clean client takes the server row. A dirty client keeps its values and moves `updatedAt` up to the server time, so the next push can land. Otherwise `INSERT … ON CONFLICT (user_id) DO UPDATE`, and `updated_at` becomes the time of that push. A clean sync does not bump the preference time and does not recreate a deleted row.
- Texts, lookups, contexts: `INSERT … ON CONFLICT DO NOTHING` for the body. A second push of the same `(user_id, id)` does not change content, lemma, or sentence. Title is the exception: a `titleUpdates` entry runs `UPDATE` of `title` only. A `textReplacements` entry is separate: one Postgres transaction deletes the old text, writes its tombstone, and inserts the new text. If the new id is already stored with the same body, the insert is skipped and the tombstone still commits. If the new id is already stored with a different body, or the quota or a constraint fails, the transaction rolls back and the old text stays. Ordinary deletions in the same request do not apply to an id that is the `oldId` of a replacement. If a tombstone exists for an id, a normal insert is suppressed and the row is not stored. The upload loads tombstones only for the ids in that request, after the tombstone inserts and the replacement transactions, so a tombstone written in the same request is visible. Tombstones are `INSERT … ON CONFLICT DO NOTHING` after the live row is deleted. They are kept until the user has 30,000. Storing one more id then drops the oldest tombstone (`deleted_at`, then kind, then id). An evicted id can be inserted again. `DELETE /api/sync` writes the same tombstone for one text or lookup. A missing or overlong id is 400 and writes nothing.
- A context whose `(user_id, language, lemma, sentence)` is already stored is not accepted under the new id. The response lists the existing id in `settled`. The client deletes its duplicate and keeps the existing id, marked synced.
- The text quota, the lookup and context caps, and length checks reject individual items. The response lists them in `rejected` and still returns 200. A quota, a row cap, or a length failure is a limit error. Any other refusal is stored on the row as `sync_error` and left out of later batches, so it cannot sit at the front of the queue. The note names the text or the looked-up word and stays until that row is deleted or Try again clears the code. An unknown database error is not described as a size limit. A batch that accepts nothing still continues to later ids.
- Field strings are clamped (title, language, sentences, lemma, surface). Text **content** is rejected when longer than 20,000 code points, not truncated. Invalid ids, empty titles, and bad dates are rejected. Client-supplied ids are accepted when they are 1–64 characters of `[A-Za-z0-9_-]`.

Account work shares one queue: sync, preference posts, remote deletions, the login choice, logout, clear, and close account. A sync captures an [epoch](glossary.md#epoch) when it starts. Logout, cancel, clear, close account, and a change of signed-in user advance that epoch. A sync that has already started does not apply its download or send a further upload after the epoch changes. `"online"` does not start a sync while the login dialog is open or while a teardown is in progress.

Each sync download page, sync upload, and account-data deletion aborts after 30 seconds, once. That attempt is not sent again until the next sync, logout, or clear. The queue moves on. A download page that already arrived stays. The page that did not finish leaves the download unfinished, and local changes are still uploaded. Logout therefore fails the flush and stays signed in, instead of waiting inside it.

Preference edits are not a separate request. They are marked dirty and travel in the next queued sync. A download that started before the edit cannot write `localStorage` once the record is dirty, and the push sends the dirty values rather than the download. If the server rejects that push because its row is newer, a clean client takes the server row. A dirty client keeps the local edit and advances `updatedAt` to the server time, so the following push is judged against that time and can replace the server row. Two devices still meet on the last push the server accepted. One device cannot roll its own newer edit back to the download it already had in flight.

Deletions travel in the same queued `POST` as creates. `DELETE /api/sync` still deletes one text or lookup and writes the same tombstone, but the app does not call it. A pull that already passed its epoch check can still insert a row; the tombstone written for that deletion makes the next pull skip it, and the push removes it on the server. There is no separate deletion for preferences. Deleting the last history row for a lemma and sentence writes a tombstone for that context. Import can tombstone contexts too.

Two devices converge on tombstones and on titles. Content of an existing id is still not merged. Preference writes are last-accepted-push: a client that has not seen the current server time cannot overwrite it.

Another tab on this browser reloads its texts and history after a sync, an import, a save, a deletion, or a clear in this tab. It stops showing a text this browser no longer holds. Two devices that are both open do not push to each other until one of them syncs.

## Auth lifecycle

```text
logged out  --OAuth-->  session
                         |
                         +-- guest DB has rows --> prompt (sync held)
                         |     bring: copy into user DB (skip existing ids), clear guest texts/lookups/contexts, sync
                         |     discard: wipe guest DB (including its definition cache), sync
                         |     cancel: drop in-flight account sync, wipe the user DB, sign out, leave guest DB
                         |
                         +-- no guest rows --> sync
                         |
logged in --log out--> flush on the queue; if the flush fails, or parked rows remain, stay signed in
                       if it succeeds, wipe user DB, signOut
logged in --clear data--> stop in-flight sync from applying,
                          DELETE /api/account/data in one transaction
                          (fresh session only),
                          wipe user DB, reset preferences to defaults, stay signed in
logged in --close account--> deleteUser first (cascade); wipe user DB and reset preferences only after that succeeds
```

Cancel on the guest prompt advances the epoch, so a pull or push already in flight does not apply. Cancel then deletes the local account database and signs out. It does not upload. It restores the preference snapshot taken when that dialog opened, so the guest language is the one from before the prompt. That includes unsynced rows left from an earlier session on this browser. The guest database is left in place. The next login downloads the server copy again; anything that existed only in that local database is gone.

Log out flushes on the queue, and tries once more if rows were written during the flush. Each flush keeps going, up to five passes, when a pass stops only because it hit the 20-round cap. If the upload fails, does not finish within 30 seconds, rows are still unsynced, or a row is parked because the server refused it, the session and the local account database stay. If the flush succeeds, the local account database is wiped and then the session ends. Preferences stay, so the guest session keeps the last language. A lookup that started while signed in writes into the database captured at the click, and does not write into the guest database after sign-out. If the epoch has moved for a flush or a teardown, that write is dropped instead of being put back after the wipe.

Switching texts clears the definition on screen and resets the reader to page 0 before the new page is shown. A definition that arrives after that switch, or after a newer lookup has started, is dropped. A found history row is still stored when the captured database is still the right one to write. A miss is not stored.

Bring-guest copies texts, lookups, and contexts. It does not copy definitions or `localStorage`. The same id with the same body is skipped. The same id with a different body is saved under a new id, and the note says so. A text over the character cap, a merge that would pass 20 MiB, or a merge that would pass the 10,000 lookup or context cap aborts the merge before copying any row; the guest database is left intact in that failure path. On success the guest texts, lookups, and contexts that were copied, skipped, or saved under a new id are cleared. Guest definitions stay in `glossamer-guest`.

Close account calls `deleteUser()` first. There is still no password, and the existing confirmation is the extra click. That deletion is accepted only while the session is younger than 10 minutes. After that, Better Auth refuses it and the error tells the user to sign in again, then retry. Clear data uses the same freshness rule: a session older than 10 minutes gets the same “sign in again” note, and nothing is deleted. Foreign keys cascade, so server rows go with the user. The local account database is wiped only after that succeeds, and `localStorage` preferences return to the defaults (clean, no server time). If that deletion fails, the local copy, the session, and the preference slot stay.

Clear data while signed in deletes server app rows in one transaction (texts, lookups, contexts, preferences, and tombstones together) and then the local account database. Other devices that already downloaded those rows are not told to delete them, because the tombstones go with the wipe. If the server deletion fails, the session is not fresh, or the request does not finish within 30 seconds, the local database and the preference slot stay. It does not delete the Better Auth user, sessions, or OAuth account row. An in-flight sync does not apply after Clear data starts. On success the preference slot is reset to the defaults and marked clean, so the next sync does not recreate the deleted row. Clear data while logged out resets the same slot after wiping the guest database.

Reloading the page while the same user is signed in does not jump the reader back to the newest text. A change of user does.

## Import

`importGuestData` checks `version === 1`, then in one transaction clears texts, lookups, contexts, and tombstones, and inserts the file. Definitions are untouched. Oversized text content, a total over 20 MiB, or a file that would pass the 10,000 lookup or context cap fails the whole import before the transaction. Invalid ids, bad statuses, and empty required fields are skipped and named in the result. Lookup and context ids that are not valid ids are refused, not truncated. Valid texts keep their ids and are stored with `synced_at: ""`. Preferences in the file become a dirty local edit (language, label, highlighting, clamped to the max lengths) and keep the `updatedAt` this browser last accepted, so the next sync pushes them through the same check as any other edit.

While signed in, import asks first. The confirmation says the file replaces the account’s texts, lookups, and contexts. On confirm, the client reads the current server ids without writing them into the database the import is about to replace, loads the file, and writes a tombstone for every server id of that kind that the file did not keep. The following sync pushes those tombstones and the file’s rows. The same id is accepted only when the body matches what the server already stored. A different body is parked and the note does not say the account was replaced. A title-only difference is not a conflict. The note after a failed upload says the sync did not finish, instead of claiming the replacement.

## Wiktapi proxy

`fetchTrimmedWord` waits for a process-local token bucket, then `GET {WIKTAPI_BASE_URL}/v1/en/word/{encodeURIComponent(word)}` with optional `?lang=`. The base URL comes from the environment and must be an absolute URL without a trailing slash. The word is a single encoded path segment, so it cannot add extra path segments. `lang` is passed through as a query parameter. The define route does not check `lang` against the language list. Any is the only special case: blank or `?` omits `lang`. An empty word, a word longer than 500 code points, or a language code other than Any longer than 32 code points is HTTP 400 and does not take a token.

Outbound Wiktapi calls share a process-local token bucket; `/api/define` and `/api/languages` are also capped inbound per client address on that isolate. Neither cap is global across serverless isolates. How those layers stack with the Vercel Firewall rule is under [Rate limiting](#rate-limiting). A caller can still use the deployment as an open proxy for English Wiktionary word lookups, bounded by those queues, by how many isolates are warm, and by Wiktapi itself. A deadline abort is a 504. A caller’s own abort is not reported as a timeout.

The upstream fetch uses `redirect: "error"` and stops reading at `WIKTAPI_MAX_BODY_BYTES` (8 MiB). A redirect, a body over that cap, a timeout, or malformed JSON becomes an error response with `Cache-Control: no-store`. Timeout is 504. The others are 502. This cap is only on the server’s Wiktapi fetches. Sync downloads are not limited to 8 MiB.

`trimWordResponse` keeps part of speech, language, senses (raw glosses if present, otherwise glosses; tags; `form_of`; `alt_of`; links; examples), IPA and rhymes, and forms. It drops forms tagged `table-tags`, `inflection-template`, or `class`. It drops anything else in the upstream JSON (categories, translations, and similar). If `lang` was requested, entries whose `lang_code` differs are dropped. A 404 from Wiktapi becomes `{ entries: [] }` and HTTP 404 from this app, with `Cache-Control: no-store`. A request that does not finish within `LOOKUP_FETCH_TIMEOUT_MS` becomes HTTP 504 with `Cache-Control: no-store`, and is not retried. A malformed or oversized body becomes HTTP 502. Upstream 429 is passed through. Other upstream 5xx become 502; other 4xx are forwarded. Successful definitions use `Cache-Control: public, s-maxage=86400, stale-while-revalidate=604800`.

`/api/languages` keeps a process-local copy for `LANGUAGE_LIST_TTL_MS` (24 hours). A hit takes no token. One refresh in flight takes one token from the same bucket as define, and other callers wait for that refresh. A failed refresh keeps the previous list. With no previous list, the Wiktapi error is returned. The list keeps codes that match a conservative Latin-tag pattern, have at least one entry, and are not `unknown` / `mul` / `mult` / `inter` / `conv`, and labels them with a small override table, then `Intl.DisplayNames`, then the Wiktapi name if it looks like Latin text, otherwise the code.

## Rendering and page model

`paginateText` splits on `Intl.Segmenter` sentences and packs them into pages of about 5,000 code points. Each page starts where the previous page ended, so a gap between sentences, including a blank line, stays on one of the two pages. Offsets are absolute positions in the full text. A sentence longer than 5,000 code points is hard-split on whitespace, and that split never cuts a surrogate pair. `segmentWords` tokenises the current page with the text language (`und` when the language is Any). If `Segmenter` is missing, it falls back to a Unicode-letter regex. `lang` and `dir` are set on the page (`rtl` for a fixed set of language codes: Arabic, Hebrew, Persian, Urdu, Yiddish, Pashto, Sindhi, Uyghur, Dhivehi, Central Kurdish, Syriac). `data-script` selects a self-hosted font stack (Literata for Latin/Cyrillic/Greek, Noto for Arabic, Hebrew, Devanagari, Thai; CJK uses fonts already on the device).

The reader attaches one click handler. It reads `data-word` and `data-start` from the button. `data-start` is an offset into the page, added to the page’s absolute start. Highlighting folds case with the text language.

## Call graphs

### Page load

The document renders the header, mark spinning, and no sentence. The sentence waits 200ms, then shows “Checking for saved texts…” if the shell is still up. A local text, or a download page that lists one, switches that line to “Loading saved texts…”. A load that finishes within 200ms shows neither line. Neither line is in the server HTML.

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
  shell -->|"just signed in, guest rows exist"| prompt["LoginSyncDialog"]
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

`handleRetry`, `handleTryAlternative`, and `handleWordSearch` all enter at `runLookup` and then `recordLookup` when the word is found. An error or a miss skips `recordLookup`. `handleSelectHistory` calls `reopenHistoryLookup` and does not call `recordLookup`. A stored `not_found` row that is now found is updated in place.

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
  clearOut["Clear data, logged out"] --> guestWipe["clearGuestDatabase"]
  clearIn["Clear data, logged in"] --> apiDel["DELETE /api/account/data"]
  apiDel --> userWipe["clearActiveDatabase"]
  close["Close account"] --> delUser["deleteUser → Better Auth, cascade"]
  delUser --> userWipe2["clearActiveDatabase"]
```

## Rate limiting

Limits sit in three places: the [Vercel Firewall](#vercel-firewall) (one Hobby rule, shared across the deployment), process-local token buckets in this app (per serverless isolate), and Better Auth’s built-in limiter on `/api/auth/*` (also per isolate). Numbers are in the [Configuration](#configuration) table (`SYNC_INBOUND_*`, `DEFINE_INBOUND_*`, `WIKTAPI_RATE_*`).

### Inbound (this app)

`/api/sync` is capped per signed-in user at burst 100 and 120 per minute (`SYNC_INBOUND_*`). `/api/define` and `/api/languages` are capped per client address at burst 30 and 60 per minute (`DEFINE_INBOUND_*`). The client key is the first `x-forwarded-for` hop, else `x-real-ip`, else `local` (`src/lib/server/inboundLimit.ts`). Both are process-local keyed token buckets: each serverless isolate has its own map, so a client that reaches several warm isolates can exceed the nominal rate. A refused request is HTTP 429 and does not reach the handler body.

### Outbound (Wiktapi)

Before a Wiktapi fetch, `acquireWiktapiSlot` takes a process-local token (`src/lib/wiktapi/rateLimit.ts`). The bucket starts with 8 tokens and refills at 30 per minute, up to 8. The wait queue is also 8 deep; a ninth caller is refused at once. An admitted caller waits at most 5 seconds from the moment it asked, including time already spent in the queue, then gets 429. That wait is not a retry. Callers on one Node process share the bucket; each isolate has its own. A language-list cache hit takes no token. One refresh in flight takes one token, and other callers wait for that refresh. This limit is shared across all clients on that isolate, not per address. It is a courtesy to the upstream host and is independent of the inbound layers: under load it can 429 even when inbound still allows the request.

### Auth

Better Auth’s own limiter on `/api/auth/*` is in-memory per isolate. It is not shared across isolates and is not configured in this repo beyond Better Auth’s defaults.

### Vercel Firewall

The Hobby plan allows one firewall rate-limit rule, set in the project’s Firewall page rather than in the repo. Add New → Rule. The rows under the description box are what is saved: name `lookups`, Request Path equals `/api/define` or Request Path equals `/api/languages`, then Rate Limit, fixed window, 120 requests per 60 seconds per IP address, follow-up Too Many Requests (429). Save Rule, then Review Changes and Publish. That is the only rate-limit rule Hobby allows. This rule was first set at 60 requests, matching `DEFINE_INBOUND_PER_MINUTE`. The 120 had been chosen for a second rule on `/api/sync`. With no room for a second rule, this one was raised to 120, and `/api/sync` stays on the in-app per-user limit only.

That firewall rule is the only define/languages limit that is global across isolates. It allows 120 requests per 60 seconds per IP. The in-app inbound bucket still applies per isolate (burst 30, 60 per minute) and can refuse a rapid series of requests on one isolate before the firewall window fills. Together they limit a public caller: the firewall caps sustained traffic per IP across the deployment; the in-app inbound bucket caps a burst on one isolate; the outbound Wiktapi bucket caps how hard this process hits the upstream host, regardless of how many clients are calling in.

## Reviewer notes

These are behaviors of the current code that are easy to miss from the product description alone.

**Personal text is stored in full where sync is on.** A signed-in user’s passages, clicked words, and surrounding sentences are in IndexedDB and in Postgres. Export writes that same material to a JSON file the user downloads. Import of a signed-in session uploads it.

**History and context rows are capped, and a download is paged.** Each user can store 10,000 lookup rows and 10,000 context rows. A new row past that is refused in the browser and again by a Postgres trigger. Older rows are not deleted to make room. The note tells the user to remove a history row. If either cap would be passed, the import is refused as a whole, and so is bringing guest rows in. Each context sentence is still truncated to 300 code points, and each history sentence to 600. Tombstones are kept up to 30,000 per user. Past that, the oldest is dropped and that id can be created again. `GET /api/sync` returns pages of 500. The client keeps asking until every kind, including tombstones, is finished. A page does not delete local rows it omitted, so a download that stops midway does not wipe the library, and the rows still waiting to upload are still uploaded. An upload asks about tombstones for the ids in that request, not the whole table.

**Ids are client-chosen.** The server accepts an id of 1–64 ASCII letters, digits, `_`, or `-` for the session’s own user. It does not accept another user’s rows, because `user_id` is taken from the session, not the body. Pull pages are ordered with the collation `"C"`, which matches JavaScript’s ordering for that alphabet.

**Content stays insert-once.** A second push does not change a text body, a lookup’s surface or sentence, or a context sentence. If the same id arrives with a different body, the server rejects it as a conflict and the client parks the row instead of marking it synced. Titles do update. Editing a synced passage or its language does not rewrite that id: this device replaces it with a new id, and the server applies the tombstone and the insert in one transaction. A lookup may change in one case: an already stored id, from `not_found` to `found`, with the lemma and chain filled in. New misses are not inserted. The same context sentence is stored once; the duplicate id is dropped and the existing id is kept. Tombstones are how deletions travel, including to another device on its next sync. Deleting the last history row for a sentence removes that context. Removing a text does not. A pull that was already past its epoch check can insert a row once; the tombstone stops the one after that.

**A refused row steps aside.** Quota, history and context caps, and length failures are the limit errors. Other refusals, including a body conflict, are parked on the row, named in a note, and left out of the next batch until the user deletes the row or tries again. They do not block later ids, and they are not described as a size limit. Log out will not discard them: if any parked row remains after the flush, the session stays.

**Preferences are one slot on the origin.** The account and the guest share `glossamer.preferences`. A sync copies the server row into that slot only when it is clean. Log out leaves the slot so the guest session keeps the last language. Clear data and close account reset it to Any and highlighting on, and a clean default is not pushed, so Clear data does not recreate the server row. Cancel sign-in puts back the snapshot from when the guest prompt opened.

**Cancel sign-in drops the local account copy without uploading.** Log out does not. If the flush fails, the session stays and the local rows stay with it. An in-flight sync does not apply after cancel, logout, clear, or close account. A lookup that finishes after sign-out is not written into the guest database.

**Signed-in import replaces the account after confirmation.** Ids present in the file and absent from the server are created. Ids present on the server and absent from the file are tombstoned. The same id does not change server content, and a different body is parked rather than treated as saved. The note says the account was replaced only when that upload finished without a parked row or a download failure. Guest import replaces only this browser’s copy.

**A miss is not cached and is not written to history.** The session cache and the public cache do not store an empty definition. Try again fetches once, and submitting the word again fetches once. A click in the text, a header search, and “Try another form” write a row only when the word is found. A `not_found` row already stored is still listed, and clicking it fetches again. A hit updates that row from `not_found` to `found`. A define request that runs out of time shows an error, stores nothing, and does not call Wiktapi again until the user retries.

**Guest and account definition caches are separate.** Merge does not copy them. They are rebuilt on demand and can be evicted LRU. Texts, lookups, and contexts are not evicted to make room.

**OAuth provider token columns stay null.** Better Auth’s `account` table still has `access_token`, `refresh_token`, and `id_token`. Create and update hooks write null, and a migration clears rows that already had a token. Session `ip_address` and `user_agent` are still stored. Closing the account cascades from `user` and removes the account row. Clear data does not.

**Dictionary content is untrusted text, rendered as text.** Trimmed glosses and the user’s own passage go through React children, not HTML injection. A hostile Wiktapi response can still put arbitrary strings on screen and into IndexedDB. The server stops reading that response at 8 MiB, and the local definition cache is still capped at 100 MB.

**There is no in-app path that sends the passage to Wiktapi.** Only individual headwords are requested, and only from the server. A compromised or replaced `WIKTAPI_BASE_URL` would send those headwords, and the language-list fetch, to that host instead.
