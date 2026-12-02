# Glossamer

Glossamer is a single-page web app for language learners. The user picks a language and pastes a passage into the app, then clicks a word to see its definition beside the text. Definitions come from [Wiktapi](https://api.wiktapi.dev) (`GET /v1/en/word/…`). Wiktapi serves Wiktionary data that [Kaikki](glossary.md#kaikki) has processed. (Specifically, I’ve used the Wiktapi instance hosted by its author, Alex Lichter.) The browser does not call Wiktapi itself. It calls Glossamer’s route handlers, and those handlers fetch the response, trim it, and cache it.

The app works without an account. In guest mode, it stores texts, lookup history, [context sentences](glossary.md#context-sentence) for each word looked up, and a definition cache in [IndexedDB](glossary.md#indexeddb). Signing in with GitHub or Google turns on account storage. While the user is signed in, all user data except definitions is [synced](glossary.md#sync) with a Postgres database hosted by [Neon](glossary.md#neon).

This document describes the code as it runs, including its limits, failure modes, and sync invariants.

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

```mermaid
flowchart LR
  ui["Browser UI: AppShell"]
  idb[("Dexie IndexedDB + localStorage")]
  proxy["src/proxy.ts CSP nonce"]
  routes["Route handlers"]
  auth["Better Auth"]
  neon[("Neon Postgres")]
  wiktapi["Wiktapi"]

  ui <--> idb
  ui --> proxy --> routes
  routes -->|define / languages| wiktapi
  routes -->|sync / import / clear| neon
  routes -->|/api/auth| auth
  auth --> neon
```

There is no `middleware.ts`. Document requests go through `src/proxy.ts`, which sets the [CSP](glossary.md#csp) [nonce](glossary.md#nonce) for that request. The proxy does not enforce auth. Each route handler enforces auth itself, or it does not.

| Route | Auth | What it does |
| --- | --- | --- |
| `GET /api/define?word&lang` | None | Proxies one word lookup to Wiktapi and returns a trimmed JSON body. |
| `GET /api/languages` | None | Proxies the Wiktapi language list. If this process already holds the list, that copy is served without another upstream request. |
| `GET/POST /api/auth/[...all]` | Better Auth | OAuth start, callback, session, sign-out, delete-user. |
| `GET /api/sync?since` | Session | Returns this user’s `accountEpoch`, `preferences`, and one [pull slice](glossary.md#pull-slice) of texts, lookups, contexts, and [tombstones](glossary.md#tombstone) with `rev > since`, plus `cursor` and `done`. If a delta cursor (`full` unset) predates evicted tombstones (`0 < since < tombstone_floor_rev`), returns `resyncRequired: true` so the client drops clean synced rows and pulls from `since=0`. [`Cache-Control`](glossary.md#cache-control) is `private, no-store`. |
| `POST /api/sync` | Session | Locks `account_sync`, assigns contiguous [revisions](glossary.md#revision) (`rev`), upserts preferences, texts (auto-forking only on concurrent offline body/language edits), lookups, contexts, and tombstones. `Cache-Control` is `private, no-store`. |
| `DELETE /api/account/data` | [Fresh session](glossary.md#fresh-session) | Increments `account_epoch` and deletes this user’s app rows in one transaction without deleting the auth user. Refused unless the session is younger than `SESSION_FRESH_AGE_SECONDS`. `Cache-Control` is `private, no-store`. |
| `POST /api/account/import` | Session | Validates a version 1 export JSON, increments `account_epoch`, and replaces this user’s app rows in one Postgres transaction. `Cache-Control` is `private, no-store`. |

Routes that change data read the Better Auth session from the incoming request headers. Every Postgres query on app tables includes `user_id = session user`. The app does not add its own [CSRF](glossary.md#csrf) token. `POST /api/sync`, `DELETE /api/account/data`, and `POST /api/account/import` reject a request when the [`Origin`](glossary.md#origin) header is present and is neither the request URL nor `BETTER_AUTH_URL`. A missing `Origin` is allowed. Fetches that change state are same-origin `fetch` calls, and they send the session cookie (`credentials` defaults to `same-origin`). Sync uploads and account imports larger than `SYNC_MAX_BODY_BYTES` are refused before they are parsed.

Inbound and outbound rate limits, including the Vercel Firewall rule and Better Auth’s limiter, are described under [Rate limiting](#rate-limiting).

Every response sends `Content-Security-Policy: frame-ancestors 'none'`, `X-Frame-Options: DENY`, `X-Content-Type-Options:` [`nosniff`](glossary.md#nosniff), `Referrer-Policy: no-referrer`, and `Permissions-Policy: camera=(), microphone=(), geolocation=()`. Document responses also get a nonce CSP from `src/proxy.ts`: `default-src 'self'`, nonce scripts with [`strict-dynamic`](glossary.md#strict-dynamic), `img-src 'self' blob: data:` plus `https://avatars.githubusercontent.com` and `https://*.googleusercontent.com`, `object-src 'none'`, `base-uri 'self'`, and `form-action 'self'`. The home route sets `instant = false` and waits for the request, so that nonce can be applied. The home route is not [prerendered](glossary.md#prerender). Development adds `'unsafe-eval'` and does not send [`upgrade-insecure-requests`](glossary.md#upgrade-insecure-requests). Production responses also send [`Strict-Transport-Security`](glossary.md#hsts)`: max-age=63072000; includeSubDomains`. A development server does not send that header, so localhost is not pinned to HTTPS.

## What the user can do

In a landscape layout, definitions are on the left and the reader is on the right. In a portrait layout, the reader is on top, and definitions stay hidden until the header toggle or a word click opens them.

```mermaid
flowchart TD
  paste["Paste / edit a text"] --> read["Read one page at a time"]
  read --> click["Click a word or search"]
  click --> def["Show definition beside the text"]
  def -->|hit| hist["Append history + optional context"]
  def -->|miss| miss["Show miss, store nothing"]
  hist --> guest{"Signed in?"}
  guest -->|no| local["Stay in guest IndexedDB"]
  guest -->|yes| sync["Sync texts, lookups, contexts"]
  local --> export["Export / import JSON"]
  sync --> export
  sync --> account["Sign out / clear data / close account"]
```

The first HTML is the header alone, with the mark spinning. It does not say that texts are loading, because the server cannot see IndexedDB, and a signed-in browser may hold newer rows than the account. A status sentence waits 200ms. If the shell is still up, it says “Checking for saved texts…”. It changes to “Loading saved texts…” only once a text has been read from this browser’s IndexedDB, or a pull slice has arrived that contains one. A load that finishes within those 200ms shows neither sentence. A library with no texts stays on the checking line until the shell is replaced by the app. The shell stays up through the session check and the local list. When this load is treated as a new sign-in, and there is nothing to ask about guest rows, the shell also stays up through the sync that follows. Once the app is showing, the same mark spins during a lookup, while the session or the language list is still loading, while a provider sign-in request is in flight, while sign-out is in progress, and while the choice about guest data is copying, discarding, or cancelling.

**Add a text.** The user searches the Wiktapi language list (plus a synthetic “Any | ?”), pastes a passage, and optionally types a title. Submit refuses a passage longer than 20,000 Unicode [code points](glossary.md#code-point), which are not [UTF-16](glossary.md#utf-16) units. When the text fits, it is written locally, and then synced if the user is signed in. The reader shows one page at a time.

**Edit a text.** The Edit text button opens that same form, already filled in. Saving an unchanged draft does nothing. Any change — title, language, or passage text — updates the local row in place under the same id (`synced_at: ""`, `updated_at: Date.now()`), keeping its `base_rev` (the server revision this browser last saw for that row). On the next [push](glossary.md#push), when `base_rev` matches the server’s `rev`, the server updates the row in place without spending a tombstone or minting a new id. If another device edited that passage’s text or language while this device was offline (`base_rev !== stored.rev`), the server preserves the stored row and saves this edit alongside it under a fresh UUID (`forked`), updating the open reader if this passage was active. Lookup history stays with the language, not with the text id.

**Read and look up.** Each word-like token is a button. A click resolves the word against Wiktionary and shows the entry. A hit appends a history row for that language. A miss is shown and is not stored. The history list is the default definitions view. Clicking a history row shows it again and does not add a row. A trash control deletes that history row. The Highlight item in the menu marks every case-insensitive match of the last clicked [surface](glossary.md#surface) on the current page. A header search looks up a typed word in the language of the open text, with an empty context sentence. A search that misses is not stored either.

**Account.** Sign in is GitHub, Google, or both, whichever credentials exist. Once signed in, the header shows the provider avatar when `user.image` is an `https` URL on `avatars.githubusercontent.com` or a `googleusercontent.com` host. That image’s accessible name is the account name, or the email when the name is empty, and its tooltip is the email. Any other stored image, or an image that fails to load, shows the name instead. A compact layout still hides the name and keeps the avatar. The header mark spins from the click until the browser leaves this page. If the provider request throws, returns an error, or does not include a redirect URL, the mark stops and the dialog says sign-in could not be started. The mark spins again while sign-out uploads pending rows and ends the session. The sign-in dialog says that signing in starts saving texts, lookup history, and context sentences to the account. If this browser still has guest rows, a second dialog offers three choices: bring them into the account, discard them, or cancel. Cancel signs out, leaves the guest rows alone, and leaves this browser’s account database in place. Sign out uploads pending rows, deletes the local account database, and signs out. If that upload fails, or if rows were refused and [parked](glossary.md#parked-row), the session stays and the local rows stay. Rows on the server stay. Menu → Clear data wipes the guest database when the user is signed out. When the user is signed in, it increments `account_epoch` on the server, wipes the app data for the account on the server and in this browser, and leaves the sign-in in place. Clear data while signed in, and close account, are accepted only while the session is younger than 10 minutes. If that window has passed, the confirmation still stands: this browser stashes the pending action, sends the user through their OAuth provider (or a short provider picker when more than one is linked), and after a fresh session returns finishes the action automatically. A cancelled or incomplete provider round-trip clears the pending action and shows a note to try again. Other signed-in devices see the incremented `accountEpoch` on their next sync and remove their previously synced copies while keeping any unsynced local edits. Either way, the saved language is set back to Any, and highlighting is set back to on, and that default is not uploaded until the user changes it. Menu → Close account deletes the Better Auth user first. This browser’s account database is wiped only after that succeeds. The language slot returns to the defaults, so a new account on this browser does not start from the closed account’s preferences. When the user is deleted, foreign keys [cascade](glossary.md#cascade), so `account_sync`, preferences, texts, lookups, contexts, and tombstones go with the user. Sign out restores this browser’s guest language. The first time there is no guest record, the guest keeps a clean copy of the account’s last language, and that copy is not uploaded on the next sign-in.

**Export / import.** Export downloads the active database (guest or account) plus preferences as JSON. Import replaces texts, lookups, and contexts in the active database. When the user is signed in, a confirmation says that import replaces the account, that any row absent from the file is deleted, and that a file over a size limit is not imported, so the passages already stored stay. Confirming calls `POST /api/account/import`, which validates the file, increments `account_epoch`, and replaces the server snapshot in one Postgres transaction before updating this browser’s IndexedDB. Guest import does not ask before a file that fits. A file over a size limit is refused for a guest as well, and the note says nothing was imported.

Info and legal copy are in the reader panel (`AppShell`). Dictionary text is rendered as React text nodes. The app does not use `dangerouslySetInnerHTML`. External links use `target="_blank"` and `rel="noreferrer"`.

## Configuration

All tunable limits live in `src/lib/config.ts`. Postgres `CHECK` constraints, the texts-quota trigger (updated in `drizzle/0010_sync_revisions.sql` to cover `INSERT OR UPDATE` and in `drizzle/0013_texts_quota_octet_length.sql` to use UTF-8 `octet_length`), the lookup and context caps in `drizzle/0006_row_caps.sql`, the tombstone cap in `drizzle/0007_deletion_cap.sql` (updated in `drizzle/0014_tombstone_floor_rev.sql` to evict by `rev ASC` and track `tombstone_floor_rev`), and the lookup-chain shape check in `drizzle/0009_lookup_chain_shape.sql` repeat the same numbers. Per-field length limits are Unicode code points (`char_length` / `charLength`), not UTF-16 units.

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
| `MAX_ID_CHARS` | 64 | Client-generated or deterministic row id (UUIDs are 36; deterministic context ids are 47). Must match `[A-Za-z0-9_-]`. |
| `DEFINITIONS_MAX_MB` | 100 | [LRU](glossary.md#lru) cap on the local definition cache. |
| `FORM_OF_MAX_DEPTH` | 3 | Auto-followed [form-of](glossary.md#form-of) / [alt-of](glossary.md#alt-of) steps. |
| `SYNC_BATCH` | 500 | Max items per pull slice across all four synced tables, and max items per kind per push batch. |
| `SYNC_INBOUND_BURST` / `SYNC_INBOUND_PER_MINUTE` | 100 / 120 | Shared cap on `/api/sync` and `/api/account/import` for one user. The counters live in Redis. If Redis does not answer, the request is allowed. |
| `DEFINE_INBOUND_BURST` / `DEFINE_INBOUND_PER_MINUTE` | 30 / 60 | Per-[isolate](glossary.md#isolate) cap on `/api/define` and `/api/languages` for one client address. The firewall rule is the cap that holds across isolates. |
| `SYNC_MAX_BODY_BYTES` | 48 MiB | Largest sync upload or account import body that is buffered. |
| `MAX_DELETIONS` | 30,000 | Max tombstones per user. A further deletion drops the lowest-`rev` tombstone and advances `tombstone_floor_rev`. |
| `SESSION_FRESH_AGE_SECONDS` | 600 | Close account and clear account data are accepted only while the session is younger than this. |
| `SYNC_FETCH_TIMEOUT_MS` | 30,000 | One pull slice, push batch, account import, or account-data deletion. |
| `SYNC_RETRY_DELAY_MS` | 3,000 | Pause before a background sync retries one timed-out or unreachable pull or push. Skipped when the browser is offline. Import, account-data deletion, sign-out, and HTTP 429 are not retried. |
| `WIKTAPI_RATE_PER_MINUTE` | 30 | Refill rate of the outbound [token bucket](glossary.md#token-bucket). One Redis bucket for the whole deployment. |
| `WIKTAPI_RATE_BURST` | 8 | Bucket capacity, and the deepest queue on one process. A further caller on that process is refused immediately. |
| `WIKTAPI_RATE_WAIT_MS` | 5,000 | Max wait for a token before HTTP 429, measured from the call. If Redis does not answer, the lookup proceeds. |
| `WIKTAPI_MAX_BODY_BYTES` | 8 MiB | Largest Wiktapi body this server will buffer. |
| `LANGUAGE_LIST_TTL_MS` | 86,400,000 | How long this process reuses a language list without taking a token. |
| `DEFINITION_SCHEMA_VERSION` | 1 | Stale cached entries are dropped and refetched. |
| `LOOKUP_STRIP_DIACRITICS_LANGS` | `ang`, `la` | Request only the [headword](glossary.md#headword) with [diacritics](glossary.md#diacritic) removed. Every other language requests the marked spelling first, then the unmarked spelling. |
| `LOOKUP_ETH_TO_THORN_LANG` | `ang` | Also try lowercase eth rewritten to thorn. History still stores the clicked spelling. |

The text quota for each user sums the UTF-8 byte lengths of `title`, `language`, `language_label`, and `content` (`utf8ByteLength` in the browser, `octet_length` in Postgres), compared with 20 MiB. In Postgres, `octet_length` reads each column’s uncompressed length from its row or TOAST header without decompressing stored text. Before a text is inserted or its text fields are updated, `texts_enforce_user_quota` takes an [advisory lock](glossary.md#advisory-lock) for that user until the transaction ends and sums `WHERE user_id = NEW.user_id AND id <> NEW.id`, so in-place edits enforce the 20 MiB cap without double-counting the row’s previous bytes. Lookup history and context sentences use the same kind of lock, and then a row count. Past 10,000 of either kind, a new id is refused and the older rows stay. Tombstones use lock class 4. Past 30,000, the lowest-`rev` tombstone for that user (`ORDER BY rev ASC, kind ASC, id ASC`, using `deletions_user_rev_idx`) is deleted, the new id is stored, and `account_sync.tombstone_floor_rev` advances to at least the evicted `rev` so stale delta clients know to run a clean full pull. Updating an existing tombstone’s timestamp and revision does not evict another.

## Data model

### Browser

`localStorage["glossamer.preferences"]` holds the active record: `{ language, languageLabel, highlighting, updatedAt,` [`dirty`](glossary.md#dirty) `, ownerId }`. `ownerId` is null for the guest. The guest record is also stored at `glossamer.preferences.guest`, and each account at `glossamer.preferences.user.{id}`. Sign-in loads that account’s saved record. When this browser has none, the account starts from the defaults, clean, so a guest edit is not copied and is not pushed. A stored record with no `ownerId` is kept for the guest. Sign-out saves the account record and restores the guest record. The first sign-out, with no guest record yet, copies the account’s language and highlighting into a clean guest record. Defaults are language `?` (“Any”), highlighting on, `dirty: false`, and `updatedAt: null`. `updatedAt` is the server time that this browser last accepted for that owner. A user edit sets `dirty` and leaves `updatedAt` unchanged. Reads during [SSR](glossary.md#ssr) return the defaults, so the server-rendered page does not depend on `localStorage`.

```mermaid
flowchart LR
  active["localStorage glossamer.preferences"]
  guestPref["glossamer.preferences.guest"]
  userPref["glossamer.preferences.user.id"]
  guestDb[("IndexedDB glossamer-guest")]
  userDb[("IndexedDB glossamer-user-id")]

  active <-->|sign-out / cancel| guestPref
  active <-->|sign-in| userPref
  guestPref -.-> guestDb
  userPref -.-> userDb
```

The paste form’s `draftLanguage` and `draftLanguageLabel` are form state. A sync does not overwrite them while the form is open. Choosing a language, by click or Enter, writes the preference, and so does submitting the form. If a language search has a single hit, that row is highlighted, and the preference is not written.

IndexedDB database name:

- signed out: `glossamer-guest`
- signed in: `glossamer-user-{betterAuthUserId}`

`setDbUser` switches which database `getDb()` returns. Stores (Dexie version 5):

| Store | Contents | Evicted automatically? |
| --- | --- | --- |
| `texts` | `id`, `title`, `language`, `languageLabel`, `content`, `created_at`, `updated_at`, `synced_at`, `base_rev`, `sync_error` | No. An insert or edit over the per-text cap or the 20 MiB total cap is rejected. |
| `deletions` | `kind` (`text` \| `lookup` \| `context`), `id`, `deleted_at`, `synced_at` | No. Kept locally until pushed (and clean tombstones cleared on epoch reset). |
| `lookups` | `id`, `language`, `edition`, `surface`, `sentence`, `lemma`, `chain` (page titles shown), `status` (`found` \| `not_found`), `looked_up_at`, `synced_at`, `base_rev`, `sync_error` | No. A new row past 10,000 is refused. |
| `contexts` | `id` (`ctx_<base64url-sha256>`), `language`, `lemma`, `sentence`, `created_at`, `synced_at`, `base_rev`, `sync_error`. Unique on language + lemma + sentence. | No. A new row past 10,000 is refused. |
| `meta` | Key `"state"`, `{ account_epoch, last_pulled_rev }` | No. Tracks the server epoch and delta-pull revision watermark. |
| `definitions` | Key `[edition, language, headword]`, trimmed JSON, timestamps, `schema_version` | Yes. LRU above 100 MB. Never synced. |

```mermaid
flowchart LR
  texts["texts"] --> sync["Synced when signed in"]
  lookups["lookups"] --> sync
  contexts["contexts"] --> sync
  deletions["deletions"] --> sync
  meta["meta epoch + last_pulled_rev"] --> sync
  definitions["definitions"] --> localOnly["Local only, LRU 100 MB"]
```

Those caps apply to each database on its own. This origin keeps `glossamer-guest` and one `glossamer-user-{id}` database for every account that has signed in here. Nothing limits how many of those databases remain. Sign out, Clear data, and Close account empty the active database. Signing in as a different account leaves the previous one in place, and so does a session that ends without one of those three. Cancel on the guest prompt leaves the account database in place as well. Every database on the origin counts toward the browser’s storage quota.

`synced_at` is `""` until the server accepts the current version of the row, and `base_rev` holds the last server `rev` accepted or pulled for that id (`0` before first sync). A refused text, lookup, or context keeps `sync_error` and is not sent again until that code is cleared. Passage and lookup ids are `crypto.randomUUID()` when created by the app; context ids are computed deterministically from normalized `(language, lemma, sentence)` via `contextId` (`"ctx_" + 43 base64url chars`). Import and sync accept an id when it is 1–64 characters of ASCII letters, digits, `_`, or `-` (imported contexts are normalized to their deterministic `contextId`). A lookup that the app inserts has `status: "found"`. `not_found` stays valid on a row that is already stored, and import and sync still accept it.

After the first successful recorded lookup, the app calls `navigator.storage.persist()` once per page load (`src/lib/storagePersist.ts`). The browser may still refuse. Guest data can disappear if the browser evicts storage.

### Server

App tables (`src/lib/server/schema/app.ts`), all keyed by the Better Auth user id:

```mermaid
erDiagram
  user ||--|| account_sync : owns
  user ||--o| preferences : owns
  user ||--o{ texts : owns
  user ||--o{ lookups : owns
  user ||--o{ contexts : owns
  user ||--o{ deletions : owns
  user ||--o{ session : auth
  user ||--o{ account : oauth

  account_sync {
    int account_epoch
    int last_rev
    int tombstone_floor_rev
  }
  texts {
    int rev
    text content
  }
  lookups {
    int rev
    text surface
  }
  contexts {
    int rev
    text lemma
  }
  deletions {
    int rev
    text kind
  }
```

- `account_sync` — primary key `user_id`. Holds `account_epoch` (integer, default `1`), `last_rev` (integer, default `0`), and `tombstone_floor_rev` (integer, default `0`, highest `rev` of any evicted tombstone in the current epoch, reset to `0` on Clear Data and Signed-In Import). Locked `FOR UPDATE` at the start of every mutating sync, clear, or import transaction for that user so `rev` values commit in gap-free monotonic order per user with zero cross-user contention.
- `preferences` — one row per user. Language, label, highlighting, `updated_at`.
- `deletions` — `(user_id, kind, id)` with `kind` in `text | lookup | context`, plus `deleted_at` and `rev`, indexed on `(user_id, rev)`.
- `texts` — primary key `(user_id, id)`, indexed on `(user_id, rev)`. Includes `created_at`, `updated_at`, and `rev`. `CHECK` lengths. `BEFORE INSERT OR UPDATE OF title, language, language_label, content` trigger `texts_enforce_user_quota` locks that user and enforces the 20 MiB cap.
- `lookups` — primary key `(user_id, id)`, indexed on `(user_id, rev)`. Includes `rev`. `CHECK` lengths and `glossamer_lookup_chain_ok`. `BEFORE INSERT` trigger `lookups_enforce_user_cap` locks that user and rejects a new id past 10,000 rows.
- `contexts` — primary key `(user_id, id)`, unique on `(user_id, language, lemma, sentence)`, indexed on `(user_id, rev)`. Includes `rev`. `CHECK` lengths. `BEFORE INSERT` trigger `contexts_enforce_user_cap` locks that user and rejects a new id past 10,000 rows.

`ON DELETE CASCADE` from `user.id` removes these rows when the auth user is deleted.

Better Auth’s own tables (`user`, `session`, `account`, `verification`) are in `src/lib/server/schema/auth.ts`. `session` stores `ip_address` and `user_agent`. `account` has columns for the OAuth `access_token`, `refresh_token`, and `id_token`, because that is Better Auth’s table. The hooks for creating and updating an account store null in those three fields, and `drizzle/0008_null_oauth_tokens.sql` clears rows that were already written. The app never reads them. Closing the account still cascades from `user` and removes the row. Clear data does not.

Definitions are not stored on the server. They can be rebuilt from Wiktapi.

## What leaves the browser

| Destination | When | Payload |
| --- | --- | --- |
| This origin, `/api/define` | Cache miss for a headword | `word`, `lang` (the text’s language code, or `?` for Any). |
| This origin, `/api/languages` | Once per page load | Nothing sensitive. |
| This origin, `/api/sync` | Signed in: load, `online`, window `focus` / `visibilitychange` (throttled to 10s), after a local write, sign out | Delta pull cursor (`since`), dirty text bodies, history rows (surface, sentence, lemma, status), context sentences, tombstones, language preference. |
| This origin, `/api/account/data` | Clear data while signed in | Session cookie only. |
| This origin, `/api/account/import` | Import while signed in | Export JSON payload (texts, lookups, contexts, preferences). |
| Better Auth | Sign-in, sign-out, close account | OAuth redirect. Provider receives Better Auth’s authorization request, not the user’s texts. |
| Wiktapi | Server-side, from the define and languages routes | The looked-up word and optional `lang`. `User-Agent: Glossamer/0.1 (+https://github.com/pjtunstall/glossamer)`. |
| Neon | Server-side | Whatever sync, account clear/import, and Better Auth write. |

```mermaid
flowchart LR
  browser["Browser"]
  origin["This origin"]
  neon[("Neon")]
  wiktapi["Wiktapi"]
  oauth["OAuth provider"]

  browser -->|"headword only /api/define"| origin
  browser -->|"languages list"| origin
  browser -->|"texts, lookups, contexts /api/sync"| origin
  browser -->|"export JSON /api/account/import"| origin
  browser -->|"session cookie clear/import"| origin
  browser -->|"OAuth redirect"| oauth
  origin -->|"word + optional lang"| wiktapi
  origin -->|"synced rows + auth"| neon
```

Source texts, and the sentences around clicked words, are personal content. They are always stored in the browser. They are stored on the server when the user is signed in and sync succeeds. They are not sent to Wiktapi. Only the individual headword is.

Wiktionary glosses, examples, [IPA](glossary.md#ipa), and inflection forms are shown in the panel and cached in IndexedDB. They are not written to Postgres.

## Lookup behavior

Candidate headwords (`normaliseHeadwords`) start with the [NFC](glossary.md#nfc) surface. Next is that string, lowercased in the language of the text ([`segmenterLocale`](glossary.md#segmenter)). Any uses the [root locale](glossary.md#root-locale) `und`, not the browser’s locale. For every language except Latin and Old English, those two forms are then requested again with [diacritics](glossary.md#diacritic) removed. The marked spelling is asked first. The unmarked spelling is asked only when the marked spelling returned no entry. For Latin (`la`) and Old English (`ang`), diacritics are removed before either form is requested. Wiktapi indexes those headwords without length marks, and the marked spelling is not requested. For Old English, the lowercase form is also requested with `ð` rewritten to `þ`. Eth stays in the request, because it is a letter. The first candidate that returns at least one entry wins. Highlighting and form-of deduplication use the same fold. With language Any (`?`), the define route omits Wiktapi’s `lang` filter and keeps entries for every language. Any follows the general rule, so a marked Latin or Old English spelling is requested as written and then without marks.

```mermaid
flowchart TD
  surface["Clicked surface NFC"] --> lower["Lowercase in text locale"]
  lower --> langKind{"Language?"}
  langKind -->|"la / ang"| stripFirst["Strip diacritics before request"]
  langKind -->|"other / Any"| marked["Request marked spelling"]
  stripFirst --> try["Try candidates in order"]
  marked -->|miss| unmarked["Request unmarked spelling"]
  marked -->|hit| win["First non-empty entry wins"]
  unmarked --> try
  stripFirst -->|"ang also ð→þ"| try
  try --> win
  win --> formOf{"Single form-of / alt-of target?"}
  formOf -->|"yes, depth < 3"| follow["Auto-follow next page"]
  follow --> formOf
  formOf -->|"several targets"| links["Show lemma links"]
  formOf -->|"no / depth done"| settle["Settle lemma = last opened page"]
```

A hit is followed automatically when every `form_of` and `alt_of` across its entries names a single next word, up to three steps. If there are several targets, they become links, and the history row’s lemma stays null until the user opens one. Opening a link fetches that word and appends it. The app does not follow further on its own. The next targets stay as links, and the lemma recorded for the click is the word that was opened. If the link fails, the entries that are already open stay, and the error is shown on that link. If the chain is still a single form-of when the depth runs out, that further target stays in `pendingLemmas` as a link. The stored lemma is the last page that was opened. The history row stores that chain: the page titles, in order.

Network errors, timeouts, HTTP 429, and a genuine miss are not written to history or to the [session cache](glossary.md#session-cache). The panel shows an error with a Try again button, or the miss with a field for another form. Try again calls `runLookup` again. Try again skips the session cache, and so does submitting a word from the search or from “Try another form”. “Try another form” displays and highlights the word that was submitted. That word is recorded only when it is found.

`fetchDefine` keeps a session cache of hits only, for the lifetime of the page. An empty 404 is not stored there. `clearDefineCache` runs when the signed-in user id changes. Empty responses, overlong responses, and error responses from `/api/define`, including 400, 429, 502, and 504, use `Cache-Control: no-store`. Successful definitions use `Cache-Control: public, s-maxage=86400, stale-while-revalidate=604800`. A define request that does not finish within `LOOKUP_FETCH_TIMEOUT_MS` (20 seconds) fails once. The panel clears “Looking up…”, shows the error and Try again, and writes nothing. The server answers 504 with `no-store`. Try again is the only retry. The Wiktapi token bucket waits at most 5 seconds from the moment the lookup asks for a token, then returns 429. That wait is not a retry. The bucket is stored in Redis and shared by every running copy. A caller beyond the burst of 8 on that process is refused immediately and does not join the queue. If Redis does not answer, the lookup proceeds without waiting. The route answers 400, and does not take a token, when the word is longer than 500 code points, or when a language code other than Any is longer than 32.

Found definitions are written to IndexedDB under the Wiktapi page title (`entry.word`) and also under the headword that was requested, so the next lookup of the clicked surface finds the hit. The session cache is keyed by the requested language and word. IndexedDB still stores hits only.

The context sentence (`contextSentenceForOffset`) is the `Intl.Segmenter` sentence that contains the click, when that sentence is at most 300 code points. Otherwise it is a window of 300 code points around the word, cut on spaces and never inside a [surrogate pair](glossary.md#surrogate-pair). That string is stored on the history row, and shortened to 600 code points if it is longer. When a lemma is settled, the same string is also stored in `contexts` under its deterministic `contextId(language, lemma, sentence)` if that triple is new. If a local `["context", id]` tombstone existed from an earlier deletion, `addContextIfNew` deletes that tombstone in the same transaction so re-looking up the sentence restores its context cleanly. A miss gets neither a history row nor a context row. A header search stores an empty sentence when the word is found, and an empty sentence is not inserted into `contexts`.

Clicking a history row does not insert a row. A stored chain is fetched title by title, so a two-step open comes back as the same entries. An older row with no chain still opens. The app requests the surface, then the stored lemma, and a direct form-of target when that target is the lemma under the case fold of the text’s language. A `not_found` row that is already stored, from an earlier session or an import, is still listed, dimmed. Clicking it fetches again. A hit updates that same row in place to `found`, fills in the lemma and the chain, and clears `synced_at` while preserving `base_rev`. On the next sync, `POST /api/sync` upgrades the stored row in place at a new `rev`. A repeated miss leaves that row as it is and does not add another. A new click in the text, a header search, and “Try another form” append a row only when the word is found. If the row’s lemma is set, it loads saved context sentences for display.

Removing a text deletes that text only. In the same transaction it writes a local tombstone, whether or not the row had been synced. Lookup history and context sentences for that language stay, including rows that came from other texts. After the deletion, the reader reloads the library from the database. If another text was open, it stays. If the removed text was open and other texts remain, the last remaining row opens, in `created_at` order. If the library is empty, the paste form opens. Deleting a history row writes a tombstone for that lookup. If no remaining lookup in that language has the same lemma and sentence, the app writes a tombstone for the context row in the same transaction. The next sync pushes those tombstones.

## Sync rules

Saving is local-first. The UI writes IndexedDB, then calls `runAccountSync` if there is a session. User data is synced on load, after a local write, when the browser comes online, when the tab regains focus or visibility (throttled to at most once every 10 seconds), and on sign out. Definition bodies are never synced.

```mermaid
flowchart TD
  localWrite["Local create / edit / delete in IndexedDB"] --> enqueue["Account queue + epoch gate"]
  focusEvent["Window focus / visibilitychange"] --> enqueue
  enqueue --> pull["GET /api/sync?since=lastPulledRev"]
  pull --> epochCheck{"remote.accountEpoch == local.accountEpoch?"}
  epochCheck -->|"no (Clear Data or Import)"| resetLocal["Drop clean synced rows, reset dirty base_rev=0, pull since=0"]
  epochCheck -->|"yes"| floorCheck{"remote.resyncRequired?"}
  floorCheck -->|"yes (since < tombstone_floor_rev)"| resetCompacted["Drop clean synced rows & synced tombstones, keep dirty base_rev, pull since=0&full=1"]
  floorCheck -->|"no"| applySlice["Apply delta slice (clean rows + tombstones) & advance lastPulledRev"]
  resetLocal --> disambiguate["Disambiguate colliding local titles"]
  resetCompacted --> disambiguate
  applySlice --> disambiguate
  disambiguate --> push["POST /api/sync (dirty texts, lookups, contexts, deletions, prefs)"]
  push --> serverTx["Lock account_sync FOR UPDATE, assign contiguous rev"]
  serverTx --> ack["Mark accepted synced (base_rev=rev), apply any forked text IDs, advance cursor"]
```

In detail:

1. **Delta pull slices (`GET /api/sync?since=<last_pulled_rev>`).** The browser reads `{ account_epoch, last_pulled_rev }` from `db.meta`. If the server’s `accountEpoch` differs from `local.account_epoch` (after Clear Account Data or a signed-in Import on another device), this browser deletes all clean synced rows (`Boolean(synced_at)`) and local tombstones, resets `base_rev = 0` on any offline dirty edits so unpushed work survives, resets clean preferences when `remote.preferences === null`, and pulls from `since = 0`. If `accountEpoch` matches but `0 < since < tombstone_floor_rev` on a delta pull (`full` unset), the server returns `resyncRequired: true`: this browser deletes clean synced rows and clean synced tombstones while keeping dirty local rows (with their `base_rev` intact) and unsynced local deletions, then pulls from `since = 0` with `full=1` on continuation slices so live rows below `tombstone_floor_rev` page through cleanly. Otherwise it pulls only rows and tombstones with `rev > since`, up to `SYNC_BATCH` (500) of the lowest-`rev` items per slice across `texts`, `lookups`, `contexts`, and `deletions`.
2. **Preferences.** Sign-in loads the signed-in user’s saved preference record, or a clean default when this browser has none. A dirty guest edit stays on the guest record and is left out of the upload. If the active record is clean, server preferences replace it (or reset it to clean defaults when `remote.preferences` is null). A dirty edit by this user is kept.
3. **Applying a pull slice.** Each slice applies in one IndexedDB transaction: incoming rows overwrite or insert clean local rows (`base_rev = row.rev`, `synced_at = now`), while locally dirty rows (`synced_at === ""`) are left untouched for push resolution. Incoming tombstones delete clean local rows (skipping dirty texts with `base_rev > 0` so push can fork offline edits rather than losing them) and are stored as synced tombstones. `last_pulled_rev` advances to `remote.cursor` in the same transaction. If a later slice fails, applied slices stay and dirty local work is still pushed.
4. **Title disambiguation.** Local titles are made distinct (`Untitled {language}`, then `" 2"`, `" 3"`, …). Synced rows come first, ordered by `created_at` and then id. Any renamed row sets `synced_at = ""` and bumps `updated_at` while preserving `base_rev`.
5. **Push batches (`POST /api/sync`).** Dirty texts, lookups, contexts, tombstones, and dirty preferences are uploaded in batches of up to 500 per kind (with `texts` additionally capped at ~2 MiB per batch), up to 20 rounds per pass and up to 5 passes. A dirty row whose id already has a local tombstone is omitted. If the server returns `epochMismatch: true`, the pass restarts so pull resets to the new `accountEpoch` before pushing. Accepted rows are marked synced (`synced_at`, `base_rev = rev`) only if the local row was not modified again while the push was in flight. When `canAdvanceCursor` is true and pull had completed, `last_pulled_rev` advances directly to `pushResult.cursor` so the browser never echo-pulls its own writes; otherwise a trailing delta pull catches up any concurrent server revisions.

A background pull slice or push batch that times out, or cannot reach the server, waits `SYNC_RETRY_DELAY_MS` and is sent once more, unless the browser is offline. A second failure is left for the next sync, focus, or local write, and the screen names what happened. Sign-out, account import, and account-data deletion each get one attempt. HTTP 429 is not retried. A definition stays one attempt as well: the panel shows the error and Try again, and the Wiktapi token-bucket wait is one delay inside that attempt, not a second call.

Server push semantics (inside one transaction locking `account_sync FOR UPDATE`):

```mermaid
flowchart TD
  pushText["Incoming dirty text"] --> exists{"Stored row for id?"}
  exists -->|no| insert["Insert at nextRev"]
  exists -->|yes| same{"sameTextFields?"}
  same -->|yes| accept["Accept at stored.rev"]
  same -->|no| base{"baseRev === stored.rev?"}
  base -->|yes| inplace["Update in place at nextRev"]
  base -->|no| titleOnly{"sameTextBody, title-only change?"}
  titleOnly -->|yes| inplace
  titleOnly -->|no| tomb{"baseRev === 0 against tombstone?"}
  tomb -->|yes| suppress["suppressed, drop locally"]
  tomb -->|no| fork["Keep stored, insert forked UUID"]
```

- **Preferences:** Sent only when dirty, carrying the `updatedAt` the client last saw. If a newer server row exists, `preferencesStatus` is `rejected`, and a dirty client advances its `updatedAt` to the server time so its next push can succeed. Otherwise `preferences` is upserted at the request’s server time.
- **Deletions:** For each valid `(kind, id)`, deletes any live row and upserts `deletions` (`ON CONFLICT DO UPDATE SET deleted_at = EXCLUDED.deleted_at, rev = EXCLUDED.rev`). Past 30,000 tombstones per user, `deletions_enforce_user_cap` drops the lowest-`rev` tombstone (`rev ASC, kind ASC, id ASC`) and raises `account_sync.tombstone_floor_rev` to at least the evicted `rev`.
- **Texts (`decideTextPush`):** When the push includes texts, the handler asks Postgres for the user’s current UTF-8 byte total (`SUM(octet_length(...))`) and fetches full rows only for the ids in that batch; it loads the user’s other ids and titles (without `content`) only if a row actually needs to fork. Each item runs inside a savepoint so a quota or constraint failure rolls back only that item and records it in `rejected`. New ids insert at `nextRev()`. Identical retries (`sameTextFields`) accept at `stored.rev`. Normal edits (`baseRev === stored.rev`) and title-only edits (`sameTextBody` with a new `title`) update the existing row in place at `nextRev()`. Unedited creates (`baseRev === 0`) against a tombstone are listed in `suppressed` and dropped locally. True concurrent offline edits (`baseRev !== stored.rev` with changed body or language, or `baseRev > 0` against a tombstone) preserve `stored` and insert the incoming edit under a fresh UUID with a disambiguated title (`forked`); the client reconciles `oldId` to `canonical` (or tombstones it if deleted) and inserts the `forked` row, updating `activeId` if the user had `oldId` open.
- **Lookups:** Tombstoned ids are suppressed. New ids insert at `nextRev()`. A stored `not_found` row pushed as `found` updates `status`, `lemma`, `chain`, and `rev = nextRev()` in place. Other existing ids accept idempotently at `stored.rev`.
- **Contexts:** Deterministic `ctx_...` ids. If tombstoned with `deleted_at > createdAt`, suppressed; if `createdAt >= deleted_at`, the tombstone is deleted and the context inserts at `nextRev()`. Existing ids accept idempotently at `stored.rev`.
- **Limits and parked rows:** Quota, row-cap, and `text_too_long` rejections show a limit notice; unexpected constraint errors set `sync_error` (`parked`) on that row so later batches skip it until the user deletes it or retries.

Account work shares one client queue (`src/lib/sync/queue.ts`) and a client [epoch](glossary.md#epoch) (`src/lib/sync/epoch.ts`). Sign-out, cancel, clear, close account, and a change of signed-in user advance that client epoch so in-flight syncs stop before applying stale work.

Another tab on this browser reloads its texts and history immediately via `BroadcastChannel` / `storage` events after a sync, import, save, deletion, or clear in this tab. Separate open devices converge on load, `online`, tab focus/visibility, or the next local write.

## Auth lifecycle

```mermaid
flowchart TD
  signedOut["Signed out"] -->|OAuth| session["Session"]
  session --> guestRows{"Guest DB has rows?"}
  guestRows -->|yes| prompt["SignInSyncDialog: sync held"]
  guestRows -->|no| sync["runAccountSync"]
  prompt -->|bring| bring["Copy into user DB, clear guest rows, sync"]
  prompt -->|discard| discard["Wipe guest DB including definitions, sync"]
  prompt -->|cancel| cancel["Advance client epoch, sign out, leave both DBs"]
  bring --> sync
  discard --> sync

  signedIn["Signed in"] -->|sign out| flush["Flush pending rows on queue"]
  flush -->|fail or parked| stay["Stay signed in, keep local rows"]
  flush -->|ok| wipeOut["Wipe user DB, signOut"]
  signedIn -->|clear data| clear["DELETE /api/account/data bumps account_epoch"]
  clear --> wipeClear["Wipe user DB, reset prefs, stay signed in"]
  signedIn -->|close account| close["deleteUser cascade first"]
  close -->|ok| wipeClose["Wipe user DB, reset prefs"]
```

Cancel on the guest prompt advances the client epoch, signs out without uploading, and leaves both databases in place, restoring the guest preference snapshot from when the prompt opened.

Sign out flushes on the queue, and tries once more if rows were written during the flush. That flush does not retry a timed-out request. If the upload fails, times out after 30 seconds, leaves unsynced rows, or leaves a parked row, the session and local account database stay. Otherwise the local account database is wiped and the session ends.

Bringing guest data in (`mergeGuestIntoActiveDb`) copies texts, lookups, and contexts without copying definitions or `localStorage`. On an id collision, a text whose `(language, languageLabel, content)` matches is skipped, and one that differs is saved under a new UUID. Contexts use deterministic `contextId`s and skip duplicates. The merge aborts up front without touching guest rows if any per-text, 20 MiB text-quota, or 10,000 lookup/context cap would be exceeded.

## Import

`parseExportPayload` checks `version === 1` and validates every item and total cap (per-text 20,000 code points, 20 MiB total UTF-8 text quota, 10,000 lookups, 10,000 contexts) before any database write. If a cap is exceeded, nothing is deleted or imported and the note names the limit. Invalid ids, bad statuses, and empty required fields are skipped and reported; valid contexts are normalized to deterministic `contextId`s and deduplicated by `(language, lemma, sentence)` keeping the earliest `created_at`.

```mermaid
flowchart TD
  file["Export JSON file"] --> parse["parseExportPayload version 1 + caps"]
  parse -->|cap exceeded| refuse["Nothing imported"]
  parse -->|ok| signed{"Signed in?"}
  signed -->|no| guestTx["One IndexedDB tx: clear texts/lookups/contexts/deletions, insert rows"]
  guestTx --> keepDef["Leave definitions intact"]
  signed -->|yes| confirm["User confirms replace"]
  confirm --> api["POST /api/account/import"]
  api --> serverTx["Lock account_sync, bump account_epoch, replace rows"]
  serverTx -->|200| localTx["Replace local user stores + writeSyncMeta"]
  localTx --> otherDevices["Other devices reset on next sync via epoch"]
```

- **Signed out (`importGuestData`):** Clears guest `texts`, `lookups`, `contexts`, and `deletions` and inserts the parsed rows in one IndexedDB transaction, leaving `definitions` intact.
- **Signed in (`POST /api/account/import`):** After user confirmation, sends the raw export JSON to the server. In one Postgres transaction locking `account_sync FOR UPDATE`, the server increments `account_epoch`, deletes existing `texts`, `lookups`, `contexts`, and `deletions` (and `preferences` when absent from the file), inserts the imported rows in chunks with fresh contiguous `rev`s, and upserts `preferences` when provided. On 200, this browser wipes its local `texts`, `lookups`, `contexts`, and `deletions` and writes the synced rows plus `{ account_epoch, last_pulled_rev: cursor }` in one IndexedDB transaction. Any other signed-in device sees the new `accountEpoch` on its next sync and replaces its synced rows cleanly.

## Wiktapi proxy

```mermaid
flowchart TD
  req["GET /api/define?word&lang"] --> validate{"Word / lang length ok?"}
  validate -->|no| bad["HTTP 400, no token"]
  validate -->|yes| inbound{"Inbound per-IP bucket?"}
  inbound -->|refuse| r429["HTTP 429"]
  inbound -->|ok| slot["acquireWiktapiSlot"]
  slot -->|queue full / wait expired| r429
  slot -->|token| fetch["GET Wiktapi /v1/en/word/…"]
  fetch -->|timeout| t504["HTTP 504 no-store"]
  fetch -->|redirect / oversize / bad JSON| t502["HTTP 502 no-store"]
  fetch -->|404| empty["entries: [], HTTP 404 no-store"]
  fetch -->|ok| trim["trimWordResponse"]
  trim --> ok["HTTP 200 public cache headers"]
```

`fetchTrimmedWord` waits for a token from the shared Redis bucket, then `GET {WIKTAPI_BASE_URL}/v1/en/word/{encodeURIComponent(word)}` with an optional `?lang=`. The base URL comes from the environment and must be an absolute URL without a trailing slash. The word is a single encoded path segment, so it cannot introduce extra path segments. `lang` is passed through as a query parameter. The define route does not check `lang` against the language list. Any is the only special case: a blank value or `?` omits `lang`. The route answers HTTP 400, and does not take a token, for an empty word, for a word longer than 500 code points, or for a language code other than Any that is longer than 32 code points.

Outbound calls to Wiktapi share that token bucket, and every running copy draws from it. `/api/define` and `/api/languages` are also capped on the way in, per client address, on that isolate. That inbound cap is local to the isolate. How those layers combine with the Vercel Firewall rule is under [Rate limiting](#rate-limiting). A caller can still use the deployment as an open proxy for word lookups in the English Wiktionary. The firewall caps each address, the shared outbound bucket caps the deployment, and Wiktapi itself caps the upstream host. An abort at the deadline is a 504. An abort that the caller requested is not reported as a timeout.

The upstream fetch uses `redirect: "error"` and stops reading at `WIKTAPI_MAX_BODY_BYTES` (8 MiB). A redirect, a body over that cap, a timeout, or malformed JSON becomes an error response with `Cache-Control: no-store`. A timeout is 504. The others are 502. This cap applies only to the server’s fetches from Wiktapi. Sync downloads are not limited to 8 MiB.

`trimWordResponse` keeps part of speech, language, and senses (raw glosses if present, otherwise glosses; tags; `form_of`; `alt_of`; links; examples), plus IPA, rhymes, and forms. It drops forms tagged `table-tags`, `inflection-template`, or `class`. It drops anything else in the upstream JSON, such as categories and translations. If `lang` was requested, entries whose `lang_code` differs are dropped. A 404 from Wiktapi becomes `{ entries: [] }` and HTTP 404 from this app, with `Cache-Control: no-store`. A request that does not finish within `LOOKUP_FETCH_TIMEOUT_MS` becomes HTTP 504 with `Cache-Control: no-store`, and is not retried. A malformed or oversized body becomes HTTP 502. An upstream 429 is passed through. Other upstream 5xx responses become 502. Other 4xx responses are forwarded. Successful definitions use `Cache-Control: public, s-maxage=86400, stale-while-revalidate=604800`.

`/api/languages` keeps a copy in this process for `LANGUAGE_LIST_TTL_MS` (24 hours). Serving that copy takes no token. One refresh in flight takes one token from the same bucket as define, and other callers wait for that refresh. A failed refresh keeps the previous list. With no previous list, the Wiktapi error is returned. The list keeps a code when the code matches a conservative pattern for Latin tags, has at least one entry, and is not `unknown`, `mul`, `mult`, `inter`, or `conv`. Labels come from a small override table, then from `Intl.DisplayNames`, then from the Wiktapi name if that name looks like Latin text, and otherwise from the code itself.

## Rendering and page model

```mermaid
flowchart TD
  content["Full passage"] --> sentences["Intl.Segmenter sentences"]
  sentences --> pack["Pack into ~5000 code-point pages"]
  pack --> page["Current page: absolute start + end"]
  page --> words["segmentWords in text language"]
  words --> buttons["Word buttons: data-word, data-start"]
  buttons --> click["One click handler"]
  click --> abs["page.start + data-start"]
  abs --> lookup["Lookup + context sentence"]
```

`paginateText` splits the text on `Intl.Segmenter` sentences and packs those sentences into reader pages of about 5,000 code points. Each page starts where the previous page ended, so a gap between sentences, including a blank line, stays on one of the two pages. Offsets are absolute positions in the full text. A sentence longer than 5,000 code points is split on whitespace anyway, and that split never cuts a surrogate pair. `segmentWords` tokenises the current page in the language of the text (`und` when the language is Any). If `Segmenter` is missing, it falls back to a regex for Unicode letters. `lang` and `dir` are set on the page. `dir` is `rtl` for a fixed set of language codes: Arabic, Hebrew, Persian, Urdu, Yiddish, Pashto, Sindhi, Uyghur, Dhivehi, Central Kurdish, and Syriac. `data-script` selects a set of fonts that the app hosts itself (Literata for Latin, Cyrillic, and Greek; Noto for Arabic, Hebrew, Devanagari, and Thai). CJK uses fonts that are already on the device.

The reader attaches one click handler. It reads `data-word` and `data-start` from the button. `data-start` is an offset into the page, added to the page’s absolute start. Highlighting folds case in the language of the text.

## Call graphs

### Page load

The document renders the header, with the mark spinning, and no sentence. The sentence waits 200ms, then shows “Checking for saved texts…” if the shell is still up. If a local text is found, or a pull slice lists one, that line changes to “Loading saved texts…”. A load that finishes within 200ms shows neither line. Neither line is in the server HTML.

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
  sync -->|a slice lists texts| loading
  shell -->|"just signed in, guest rows exist"| prompt["SignInSyncDialog"]
  loading --> ready["setReady, show the app"]
  holdCheck --> ready
  prompt --> ready
```

### Paste or edit a text

```mermaid
flowchart TD
  form["handleSubmit"] --> cap{"content ≤ 20_000 code points?"}
  cap -->|no| err["form error"]
  cap -->|yes| save["saveText (in place on edit, keeping base_rev)"]
  save --> quota{"local total ≤ 20 MiB?"}
  quota -->|no| err
  quota -->|yes| put["texts.put (synced_at = '')"]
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
  rec --> addC["addContextIfNew (deterministic ctx_ id) if lemma settled"]
  rec --> persist["requestPersistentStorage"]
  rec -->|"signed in"| sync["performSync"]
  run -->|"not_found or error"| showMiss["show it, write nothing"]
  links --> open["handleOpenLemma → openLemmaLink → recordLookup"]
```

`handleRetry`, `handleTryAlternative`, and `handleWordSearch` all enter at `runLookup`, and then at `recordLookup` when the word is found. An error or a miss skips `recordLookup`. `handleSelectHistory` calls `reopenHistoryLookup` and does not call `recordLookup`. A stored `not_found` row that is now found is updated in place.

### Account sync

```mermaid
flowchart TD
  run["runAccountSync"] --> pull["GET /api/sync?since=last_pulled_rev"]
  pull --> epoch{"remote.accountEpoch == local.account_epoch?"}
  epoch -->|no| reset["drop clean synced rows, reset dirty base_rev=0, pull since=0"]
  epoch -->|yes| compacted{"remote.resyncRequired?"}
  compacted -->|yes| resetFloor["drop clean rows & synced tombstones, pull since=0&full=1"]
  compacted -->|no| apply["applyDeltaPullSlice (clean rows + tombstones, advance cursor)"]
  reset --> apply
  resetFloor --> apply
  apply --> morePull{"done?"}
  morePull -->|no| pull
  morePull -->|yes| titles["disambiguateTextTitles"]
  titles --> push["POST /api/sync (dirty texts, lookups, contexts, deletions, prefs)"]
  push --> lock["lock account_sync FOR UPDATE, assign contiguous rev"]
  lock --> ack["mark accepted (base_rev=rev), reconcile forked texts, advance cursor"]
  ack --> morePush{"progressed and dirty remain and round < 20?"}
  morePush -->|yes| push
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
  ask -->|no| replace["importGuestData replaces local guest stores"]
  ask -->|yes| confirm["confirm replace"]
  confirm --> apiImp["POST /api/account/import (bumps account_epoch in one tx)"]
  apiImp --> localSnap["replace local user stores + writeSyncMeta"]
  clearOut["Clear data, signed out"] --> guestWipe["clearGuestDatabase"]
  clearIn["Clear data, signed in"] --> apiDel["DELETE /api/account/data (bumps account_epoch)"]
  apiDel --> userWipe["clearActiveDatabase + writeSyncMeta"]
  close["Close account"] --> delUser["deleteUser → Better Auth, cascade"]
  delUser --> userWipe2["clearActiveDatabase"]
```

## Rate limiting

Limits sit in four places. The [Vercel Firewall](#vercel-firewall) has one Hobby rule, shared across the deployment. Sync and the outbound Wiktapi bucket keep their counters in Redis, so every running copy uses the same numbers. Define and languages also have a token bucket in the process, one per serverless isolate. Better Auth has its own limiter on `/api/auth/*`, also per isolate. The numbers are in the [Configuration](#configuration) table (`SYNC_INBOUND_*`, `DEFINE_INBOUND_*`, `WIKTAPI_RATE_*`).

```mermaid
flowchart TD
  client["Client request"] --> path{"Path?"}
  path -->|"/api/define or /api/languages"| fw["Vercel Firewall: 120 / 60s / IP"]
  fw --> defineIn["Inbound DEFINE bucket per isolate / IP"]
  defineIn --> out["Outbound Wiktapi bucket in Redis"]
  out --> upstream["Wiktapi"]
  path -->|"/api/sync or /api/account/import"| syncIn["Inbound SYNC bucket in Redis / user"]
  syncIn --> handler["Handler / Postgres"]
  path -->|"/api/auth/*"| authLim["Better Auth limiter per isolate"]
  authLim --> authH["Better Auth handlers"]
```

### Inbound (this app)

`/api/sync` and `/api/account/import` are capped per signed-in user at a burst of 100 and 120 per minute (`SYNC_INBOUND_*`). That bucket is stored in Redis (`src/lib/server/sharedBucket.ts`), so the cap holds no matter which copy receives the request. When Redis does not answer, the request is allowed. `/api/define` and `/api/languages` are capped per client address at a burst of 30 and 60 per minute (`DEFINE_INBOUND_*`). The client key is the first `x-forwarded-for` hop, otherwise `x-real-ip`, otherwise `local` (`src/lib/server/inboundLimit.ts`). That bucket lives in the process. Each serverless isolate has its own map, so a client that reaches several warm isolates can pass it and still be stopped by the firewall rule. A refused request is HTTP 429 and does not reach the handler body.

### Outbound (Wiktapi)

Before a Wiktapi fetch, `acquireWiktapiSlot` takes a token from a bucket stored in Redis (`src/lib/wiktapi/rateLimit.ts`). The bucket starts with 8 tokens and refills at 30 per minute, up to 8. Every running copy draws from that same bucket. The wait queue on one process is 8 deep. A ninth caller on that process is refused at once. A caller that was admitted waits at most 5 seconds from the moment it asked, including time it already spent in the queue, and then gets 429. That wait is not a retry. When Redis does not answer, the lookup proceeds without taking a token and without waiting. A hit in the language-list cache takes no token. One refresh in flight takes one token, and other callers wait for that refresh. This limit is shared by every client of the deployment. It is a courtesy to the upstream host, and it is independent of the inbound layers. Under load the bucket can answer 429 even when the inbound limit still allows the request.

### Auth

Better Auth’s own limiter on `/api/auth/*` is held in memory, per isolate. It is not shared across isolates, this repo does not configure it beyond Better Auth’s defaults, and there is no shared store for that counter. Sign-in is OAuth only, so the limiter is not protecting a password check.

### Vercel Firewall

The Hobby plan allows one rate-limit rule in the firewall. It is set on the project’s Firewall page, not in the repo. Add New → Rule. The rows under the description box are what is saved: name `lookups`, Request Path equals `/api/define` or Request Path equals `/api/languages`, then Rate Limit, a fixed window, 120 requests per 60 seconds per IP address, and the follow-up action Too Many Requests (429). Save Rule, then Review Changes and Publish. That is the only rate-limit rule Hobby allows. This rule was first set at 60 requests, matching `DEFINE_INBOUND_PER_MINUTE`. The figure 120 had been chosen for a second rule on `/api/sync`. With no room for a second rule, this one was raised to 120. `/api/sync` stays on the shared Redis limit per user.

That firewall rule is the only limit on define and languages that is global across isolates. It allows 120 requests per 60 seconds per IP. The in-app inbound bucket still applies on each isolate (a burst of 30, and 60 per minute). It can refuse a rapid series of requests on one isolate before the firewall window fills. Together they limit a public caller. The firewall caps sustained traffic per IP across the deployment. The in-app inbound bucket caps a burst on one isolate. The outbound Wiktapi bucket caps how often the deployment calls the upstream host, no matter how many clients are calling in and no matter how many copies are running.

## Reviewer notes

These are behaviors of the current code that are easy to miss from the product description alone.

**Personal text is stored in full when sync is on.** A signed-in user’s passages, clicked words, and surrounding sentences are in IndexedDB and in Postgres. Export writes that same material to a JSON file that the user downloads. Importing while signed in uploads it.

**Delta pulls use a per-user revision cursor, and caps protect storage.** Each user can store 20 MiB of texts, 10,000 lookup rows, and 10,000 context rows. A new row or passage growth past a cap is refused in the browser and by a Postgres trigger without deleting older rows. Tombstones are kept up to 30,000 per user; past that, the lowest-`rev` tombstone is dropped and `account_sync.tombstone_floor_rev` advances to the evicted `rev` so any stale device (`0 < since < tombstone_floor_rev`) runs a clean full pull from `since = 0` instead of keeping deleted rows locally, while up-to-date devices continue normal delta pulls. `GET /api/sync?since=<rev>` returns delta pull slices of up to 500 changed items ordered by `rev`, so routine syncs after word clicks transfer only new revisions rather than re-scanning the library.

**Edits update in place, and concurrent offline passage edits auto-fork.** Editing a passage’s title, language, or text updates the existing id in place when `base_rev` matches `stored.rev`, without spending a tombstone. Title-only edits update in place even when `base_rev` is stale, so automatic title disambiguation never duplicates passages. If two devices edit the same passage’s text or language offline (`base_rev !== stored.rev`), the server preserves `stored` and saves the incoming edit under a new UUID (`forked`), so neither edit is lost and no `conflict` row ever blocks sign-out. See [a-text-body-is-written-once.md](a-text-body-is-written-once.md).

**Context sentences have deterministic ids.** `contextId(language, lemma, sentence)` hashes the NFC-normalized triple into `ctx_<43 base64url chars>`, so two devices looking up the same word in the same sentence always write the same id. Looking up a word in a previously tombstoned context sentence clears the tombstone when `createdAt >= deletedAt`.

**Clear data and signed-in import propagate across devices via `account_epoch`.** Both `DELETE /api/account/data` and `POST /api/account/import` increment `account_epoch` inside a transaction locking `account_sync`. Any other signed-in browser seeing a new `accountEpoch` deletes its clean previously synced rows, resets `base_rev = 0` on any offline dirty edits so unpushed local work survives, and pulls the new generation from `since = 0`.

**Each owner has a preference record.** The active key is `glossamer.preferences`. The guest and each account have a saved key. Sign-in loads that account’s record, or a clean default when this browser has none. Clear data and close account reset that owner’s record to Any and highlighting on, clean, so Clear data does not recreate the deleted server row. Cancel sign-in puts back the guest snapshot from when the prompt opened.

**Cancel sign-in keeps the local account copy.** It signs out without uploading and without deleting that database. Unsynced rows from an earlier session on this browser stay for the next sign-in of that account. Sign out still uploads first. If the flush fails, the session stays, and the local rows stay with it.

**A miss is not cached, and it is not written to history.** The session cache and the public cache do not store an empty definition. A click in the text, a header search, and “Try another form” write a row only when the word is found. A `not_found` row that is already stored is still listed, and clicking it fetches again; a hit upgrades that row in place from `not_found` to `found`.

**The guest cache of definitions and the account cache are separate.** A merge does not copy them. They are rebuilt on demand, and they can be evicted by the [LRU](glossary.md#lru) rule. Texts, lookups, and contexts are not evicted to make room.

**OAuth provider token columns stay null.** Better Auth’s `account` table still has `access_token`, `refresh_token`, and `id_token`. The hooks for create and update write null, and a migration clears rows that already had a token. Session `ip_address` and `user_agent` are still stored. Closing the account cascades from `user` and removes the account row. Clear data does not.

**Dictionary content is untrusted text, and it is rendered as text.** Trimmed glosses, and the user’s own passage, go through React children. They are not injected as HTML. The server stops reading Wiktapi responses at 8 MiB, and the local cache of definitions is capped at 100 MB.

**No path in the app sends the passage to Wiktapi.** Only individual headwords are requested, and only from the server.
