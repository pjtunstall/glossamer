# Glossamer

Glossamer is a single-page web app for language learners. The user picks a language and pastes a passage into the app, then clicks a word to see its definition beside the text. Definitions come from [Wiktapi](https://api.wiktapi.dev) (`GET /v1/en/word/…`), which serves Wiktionary data processed by [Kaikki](glossary.md#kaikki).

The app works with or without an account. Either way, Wiktionary definitions are cached locally in a shared IndexedDB database (`glossamer-definitions`, 100 MB [LRU](glossary.md#lru)). In guest mode, the app stores user-specific data (texts, lookup history, and [context sentences](glossary.md#context-sentence) in [IndexedDB](glossary.md#indexeddb) (`glossamer-guest`) and preferences) in [`localStorage`](glossary.md#localstorage). When signed in, user-specific data is read and written against a Postgres database hosted by [Neon](glossary.md#neon). Sign-in is via GitHub or Google.

This document describes the code as it runs, including its limits, failure modes, and storage model.

## Contents

- [Stack and entry points](#stack-and-entry-points)
- [What the user can do](#what-the-user-can-do)
- [Configuration](#configuration)
- [Data model](#data-model)
  - [Browser](#browser)
  - [Server](#server)
- [What leaves the browser](#what-leaves-the-browser)
- [Lookup behavior](#lookup-behavior)
- [Storage and network model](#storage-and-network-model)
  - [Cross-device library events](#cross-device-library-events)
- [Auth lifecycle](#auth-lifecycle)
- [Import and export](#import-and-export)
- [Wiktapi proxy](#wiktapi-proxy)
- [Rendering and page model](#rendering-and-page-model)
  - [Reader addresses](#reader-addresses)
- [Call graphs](#call-graphs)
- [Rate limiting](#rate-limiting)
  - [Inbound (this app)](#inbound-this-app)
  - [Outbound (Wiktapi)](#outbound-wiktapi)
  - [Auth](#auth)
  - [Vercel Firewall](#vercel-firewall)
- [Polish](#polish)

## Stack and entry points

- Next.js App Router (`next` 16). The shell layout (`src/app/(shell)/layout.tsx`) renders `AppShell` for every reader address. `AppShell` is the composition root. `useLibrary`, `useLookup`, and `useAccount` own the library, the definitions, and the account flows. Hook tests in `src/components/shell/` cover boot, save, delete, lookup, and the three reload paths. The header, the definitions column, and the reader column live under `src/components/shell/`. Confirm, bring, reauth, and sign-in are native `<dialog>` elements. `useModalDialog` in `src/components/SyncDialogs.tsx` opens and closes each one from its `open` flag.
- `npm test` runs `tsc --noEmit`, then Vitest. The TypeScript check includes the test files. `next build` type-checks those same files. Vitest itself does not.
- Client storage goes through [`LibraryStore`](glossary.md#librarystore) (`src/lib/store/LibraryStore.ts`): `GuestStore` (`src/lib/store/guestStore.ts`) when signed out, backed by [Dexie](glossary.md#dexie) on `glossamer-guest` (`src/lib/db/guestDb.ts`) plus `localStorage` (`src/lib/store/guestPreferences.ts`); and `AccountStore` (`src/lib/store/accountStore.ts`) when signed in, calling authenticated route handlers via `apiFetchJson` (`src/lib/store/apiFetch.ts`). Public dictionary definitions use `glossamer-definitions` (`src/lib/db/definitionsDb.ts`). `glossamer-pending-import` holds a signed-in import file only while that import waits for a [recent session](glossary.md#recent-session).
- Postgres on Neon via [Drizzle](glossary.md#drizzle) (`src/lib/server/postgres.ts`). App traffic, including Better Auth, uses the [pooled](glossary.md#pool) `DATABASE_URL`, logged in as `glossamer_app`. Migrations and dumps use the direct `DATABASE_URL_UNPOOLED`, logged in as the database owner (`drizzle.config.ts`). `sslmode` is always rewritten to `verify-full`, including when the URL says `disable` or `allow`.
- Auth is [Better Auth](glossary.md#better-auth) with the Drizzle adapter, and [OAuth](glossary.md#oauth) only (`src/lib/auth.ts`). GitHub and Google are registered only when both the client id and the secret are set. The auth config has no email/password provider. `user.deleteUser` is enabled, and it succeeds only while the session is younger than `SESSION_RECENT_AGE_SECONDS` (10 minutes). Sessions are Better Auth cookies (`nextCookies()`). In production the process refuses to boot unless `BETTER_AUTH_URL` starts with `https://`.
- [openapi.yaml](../openapi.yaml) describes the HTTP routes, including the status and body each handler returns today. Update that file when a route, request, response, status, or documented limit changes.

```mermaid
flowchart LR
  ui["Browser UI: AppShell + LibraryStore"]
  guestDb[("glossamer-guest + localStorage")]
  defDb[("glossamer-definitions 100 MB LRU")]
  proxy["src/proxy.ts"]
  routes["Route handlers"]
  auth["Better Auth"]
  neon[("Neon Postgres")]
  redis[("Upstash Redis")]
  wiktapi["Wiktapi"]

  ui <-->|"guest mode"| guestDb
  ui <-->|"definition cache"| defDb
  ui --> proxy --> routes
  proxy -->|readAccountSession| auth
  routes -->|define / languages| wiktapi
  routes -->|"library and account, glossamer_app"| neon
  routes -->|rate limits and library events| redis
  routes -->|/api/auth| auth
  auth -->|"sessions, glossamer_app"| neon
```

Document requests and `/api` requests go through `src/proxy.ts`. For a document, the proxy sets the [CSP](glossary.md#csp) [nonce](glossary.md#nonce) for that request. `GET /api/define` and `GET /api/languages` are public. `/api/auth/[...all]` is Better Auth’s own handler. The proxy does not call `readAccountSession` for those three. Every other `/api` path calls `readAccountSession` (`src/lib/server/apiHelpers.ts`). On `POST`, `PATCH`, `PUT`, and `DELETE`, an [`Origin`](glossary.md#origin) that is missing, or that is neither the request URL nor `BETTER_AUTH_URL`, returns 403, and the session is not loaded. A cookie that does not name a user returns 401, and the handler does not run. Next.js calls `src/proxy.ts` on its own, before the route handler. The app does not call that function. The proxy uses the session only to allow or refuse the request, and it does not pass `user.id` onward. The handler loads the session again because the query needs that id. `requireAccountAuth` does that and returns `user.id` for the query. It takes one account token on a grant. If Redis is missing or does not answer, `requireAccountAuth` returns HTTP 503 and the account bucket stays as it is. A route that forgets this second call is still refused when the cookie does not name a user. `DELETE /api/account/data` calls `readAccountSession` itself, then allows the delete only while the session is recent.

| Route | Auth | What it does |
| --- | --- | --- |
| `GET /api/define?word&lang` | None | Proxies one word lookup to Wiktapi and returns a trimmed JSON body. |
| `GET /api/languages` | None | Proxies the Wiktapi language list. If this process already holds the list, that copy is served without another upstream request. |
| `GET/POST /api/auth/[...all]` | Better Auth | OAuth start, callback, session, sign-out, delete-user. |
| `GET /api/bootstrap` | Session | Returns `{ preferences, texts }` ordered by `(created_at ASC, id ASC)`. [`Cache-Control`](glossary.md#cache-control) is `private, no-store`. |
| `GET /api/texts` | Session | Lists saved texts ordered by `(created_at ASC, id ASC)`. `Cache-Control` is `private, no-store`. |
| `POST /api/texts` | Session | Creates a saved text under advisory lock `1` (20 MiB UTF-8 quota, title disambiguation). Idempotent on `(user_id, id)`: returns `201` on create, `200` on retry. |
| `PATCH /api/texts/[id]` | Session | Updates a saved text in place under advisory lock `1` when the body’s millisecond `updated_at` matches the stored row (title disambiguation excluding `id`, 20 MiB UTF-8 quota). A newer row is left as it is and returned with HTTP 409. |
| `DELETE /api/texts/[id]` | Session | Deletes a saved text when the body’s millisecond `updated_at` matches. A newer row is left as it is and returned with HTTP 409. A missing row returns `{ ok: true }`. Leaves lookup history and contexts intact. |
| `GET /api/lookups?lang` | Session | Returns one page of lookup history for `lang`, newest first (`looked_up_at`, then `id`). `before` and `before_id` ask for the next older page. |
| `POST /api/lookups` | Session | Inserts a lookup (`ON CONFLICT DO NOTHING`) and, inside a savepoint, any deterministic context sentence, returning `{ lookup, contexts, contextError? }`. |
| `PATCH /api/lookups/[id]` | Session | Updates `lemma` / `chain` on a lookup (promoting `not_found` → `found` when settled) and returns `{ lookup, promoted, contexts, contextError? }`. |
| `DELETE /api/lookups/[id]` | Session | Deletes a lookup and, in the same transaction, prunes its context sentence if no sibling lookup for `(user_id, language, lemma)` shares it. |
| `GET /api/contexts?lang&lemma` | Session | Lists stored context sentences for `(user_id, lang, lemma)` ordered by `(created_at ASC, id ASC)`. |
| `GET /api/preferences` | Session | Returns `{ preferences }` for this user. `preferences` is `null` when no row exists. |
| `PUT /api/preferences` | Session | Upserts the user’s preferences (`language`, `languageLabel`, `highlighting`, `palette`). |
| `POST /api/account/bring` | Session | Copies guest `{ texts, lookups, contexts }` into an account that has none of those rows yet, in one transaction under advisory locks `(1, 2, 3)`. |
| `GET /api/account/export` | [Recent session](glossary.md#recent-session) | Exports `{ version: 1, exported_at, preferences?, texts, lookups, contexts }`. Refused unless the session is younger than `SESSION_RECENT_AGE_SECONDS`. |
| `POST /api/account/import` | [Recent session](glossary.md#recent-session) | Validates a version 1 export JSON and, in one Postgres transaction, replaces this user’s texts, lookups, and contexts. Preferences are updated when the file includes them. Refused unless the session is younger than `SESSION_RECENT_AGE_SECONDS`. |
| `DELETE /api/account/data` | [Recent session](glossary.md#recent-session) | Deletes this user’s `texts`, `lookups`, `contexts`, and `preferences` in one transaction without deleting the auth user. Refused unless the session is younger than `SESSION_RECENT_AGE_SECONDS`. |
| `GET /api/realtime` | Session | Server-Sent Events for `library.changed` on channel `user:` plus the session user id. A granted connection takes one token from the account rate limit. HTTP 503 leaves that bucket as it is. |

Authenticated `Library` and `Account` JSON routes send `Cache-Control: private, no-store`. The realtime stream sends `Cache-Control: no-cache`. Every Postgres query on app tables includes `user_id` equal to the `user.id` from `readAccountSession`, and runs inside `withUser`, which sets `glossamer.user_id` for that transaction. Row-level security on those tables is described under [Server](#server). The app does not add its own [CSRF](glossary.md#csrf) token. Mutating routes rely on the Origin check in `readAccountSession`. Fetches that change state are same-origin `fetch` calls and send the session cookie (`credentials` defaults to `same-origin`). Request bodies larger than `ACCOUNT_MAX_BODY_BYTES` (48 MiB on import and bring; smaller caps on individual CRUD writes) are refused before they are parsed.

Inbound and outbound rate limits, including the Vercel Firewall rule and Better Auth’s limiter, are described under [Rate limiting](#rate-limiting).

Every response sends `Content-Security-Policy: frame-ancestors 'none'`, `X-Frame-Options: DENY`, `X-Content-Type-Options:` [`nosniff`](glossary.md#nosniff), `Referrer-Policy: no-referrer`, and `Permissions-Policy: camera=(), microphone=(), geolocation=()`. Document responses also get a nonce CSP from `src/proxy.ts`: `default-src 'self'`, nonce scripts with [`strict-dynamic`](glossary.md#strict-dynamic), `img-src 'self' blob: data:` plus `https://avatars.githubusercontent.com` and `https://*.googleusercontent.com`, `object-src 'none'`, `base-uri 'self'`, and `form-action 'self'`. The shell layout and the not-found route set `instant = false` and wait for the request, so that nonce can be applied. Reader addresses share that layout. Those addresses, and the not-found route, are not [prerendered](glossary.md#prerender). Development adds `'unsafe-eval'` and does not send [`upgrade-insecure-requests`](glossary.md#upgrade-insecure-requests). Production responses also send [`Strict-Transport-Security`](glossary.md#hsts)`: max-age=63072000; includeSubDomains`. A development server does not send that header, so localhost is not pinned to HTTPS.

## What the user can do

In a landscape layout, definitions are on the left and the reader is on the right. In a portrait layout, the reader is on top, and definitions stay hidden until the header toggle or a word click opens them.

```mermaid
flowchart TD
  paste["Paste / edit a text"] --> read["Read one page at a time"]
  read --> pick["Click a word or search"]
  pick --> def["Show definition beside the text"]
  def -->|hit| hist["Save lookup + optional context via LibraryStore"]
  def -->|miss| miss["Show miss, store nothing"]
  hist --> guest{"Signed in?"}
  guest -->|no| local["Stored in glossamer-guest IndexedDB"]
  guest -->|yes| server["Stored directly in Neon Postgres"]
  local --> export["Export / import JSON"]
  server --> export
  server --> account["Sign out / clear data / close account"]
```

The first HTML is the header alone, with the Glossamer cobweb logo spinning. A status sentence waits 200ms. If the shell is still up, a guest load says “Checking for saved texts…”. A signed-in load switches to “Loading saved texts…” as soon as the session is known, before `store.bootstrap()` returns, including when the account has no texts. A load that finishes within those 200ms shows neither sentence. Once the app is showing, the same logo spins during a lookup, while the session or the language list is still loading, while a provider sign-in request is in flight, while sign-out is in progress, and while guest data is being brought into the account.

**Add a text.** The user searches the Wiktapi language list (plus a synthetic “Any | ?”), pastes a passage, and optionally types a title. Submit refuses a passage longer than 20,000 Unicode [code points](glossary.md#code-point), which are not [UTF-16](glossary.md#utf-16) units. When the text fits, `store.createText` writes it to `glossamer-guest` (when signed out) or `POST /api/texts` (when signed in). Titles are automatically disambiguated against existing saved texts (`Title 2`, `Title 3`, …). `GuestStore` builds that taken-title set with `normalizeTitle`, so a stored `" Poem "` occupies `"Poem"` and the next `"Poem"` becomes `"Poem 2"`. The texts routes build the set from the stored spelling, so a new text titled `"Poem"` can keep that title. The reader shows one page at a time. Each page has its own address, so Back and Forward in the browser turn pages.

**Edit a text.** The Edit text button opens that same form, already filled in. Saving an unchanged draft does nothing. While that row is still in the active library, any change — title, language, or passage text — calls `store.updateText`, updating it in place under the same id (`PATCH /api/texts/[id]` when signed in, or in `glossamer-guest` when signed out). A signed-in save sends the millisecond `updated_at` that was loaded into the form. If the stored row is newer, the server returns 409. This tab drops the draft and shows the passage from that response. Signing out or switching accounts while the form is open keeps the draft on screen and clears that id. Saving then calls `store.createText` in the library that is active now. An update that comes back `not_found` does the same. Lookup history stays with the language, not with the text id.

**Read and look up.** Each word-like token is a button. A click resolves the word against Wiktionary and shows the entry. A hit appends a history row for that language (`store.recordLookup`). A miss is shown and is not stored. The history list is the default definitions view. It loads 40 rows at a time, newest first. Scrolling to the end of the list loads the next 40. When the history changes on another device, the list shows the newest page again. Clicking a history row shows it again and does not add a row. A trash control deletes that history row (`store.deleteLookup`). The Highlight item in the menu marks every case-insensitive match of the last clicked [surface](glossary.md#surface) on the current page. A header search looks up a typed word in the language of the open text, with an empty context sentence. A search that misses is not stored either. When the passage language is Any, the panel shows the language of each entry above the headword, because one spelling can belong to several languages.

**Account.** Sign in is GitHub, Google, or both, whichever credentials exist. Once signed in, the header shows the provider avatar when `user.image` is an `https` URL on `avatars.githubusercontent.com` or a `googleusercontent.com` host. That image’s accessible name is the account name, or the email when the name is empty, and its tooltip is the email. Any other stored image, or an image that fails to load, shows the name instead. A compact layout still hides the name and keeps the avatar. The sign-in dialog says “Choose a provider,” then explains that texts saved while signed in stay with the account, and that texts already in this browser can be added on a new account or otherwise stay here until you sign out. `GET /api/bootstrap` always runs first. When this session created the account (`isNewAccountSession`: the user row and the session are within 60 seconds of each other) and `glossamer-guest` holds saved rows, a dialog (`SignInSyncDialog`) asks whether to bring them in. Signing in to an older account does not ask; guest rows stay in this browser for the next time you are signed out:

- **Bring into account:** uploads the guest texts, lookups, and contexts to `POST /api/account/bring`, clears `glossamer-guest`, and reloads the account library.
- **Leave in browser:** stays signed in and does not touch `glossamer-guest`. Esc does the same. Sign out returns to those rows. Clear data, from the menu while signed out, is what deletes them.

Sign-in also performs a best-effort cleanup (`cleanupLegacyUserDb`) of any legacy `glossamer-user-{id}` IndexedDB left over from the earlier local-first version. Sign out ends the session immediately (all signed-in writes were already sent directly to the server) and switches back to `GuestStore` and the guest preference record. An open text form stays open, and saving it writes a new guest text. Menu → Clear data wipes `glossamer-guest` when signed out, or calls `DELETE /api/account/data` when signed in (wiping the user’s `texts`, `lookups`, `contexts`, and `preferences` on the server while keeping the sign-in). Clear data while signed in, close account, export, and import are accepted only while the session is younger than 10 minutes. If that window has passed, this browser stores the pending action and, for an import, the chosen file. The browser then sends the user through their OAuth provider, or a short provider picker when more than one provider is linked. After a recent session returns, the action runs without asking again. Menu → Close account calls `deleteUser` via Better Auth, which [cascades](glossary.md#cascade) through `session`, `account`, `preferences`, `texts`, `lookups`, and `contexts`, and resets preferences to defaults. Before the user row is deleted, a `library` event is published so another signed-in tab reloads. That tab’s next library request finds no session, and the shell returns to the guest library.

**Export / import.** Export downloads the active library as a version 1 JSON file. When the user is signed out, `GuestStore.exportAll` builds that file. When the user is signed in, `GET /api/account/export` builds it, and the route refuses the call unless the session is younger than 10 minutes. Import replaces texts, lookups, and contexts, and it updates preferences when the file includes them. Signed out, import checks the file and replaces `glossamer-guest` in one IndexedDB transaction. `glossamer-definitions` stays as it is. Signed in, a confirmation says that the file replaces the account, that any row absent from the file is deleted, and that a file over a size limit is not imported. Confirming calls `POST /api/account/import`. That route checks the same 10-minute window, validates the file, and replaces the server rows in one Postgres transaction. The UI then reloads. If the signed-in session is older than 10 minutes, the browser stores the pending action and sends the user through OAuth, or through a short provider picker when more than one provider is linked. For import, the browser also stores the chosen file in `glossamer-pending-import` until the recent session returns, the user cancels, or the confirm fails. After the recent session returns, the export downloads, or the import runs, without asking again.

About is `/info` and the legal notice is `/legal`. Both open in the reader panel. If the notice was opened from a passage, Back returns to that passage.

## Configuration

All tunable limits live in `src/lib/config.ts`. Postgres `CHECK` constraints, the texts-quota trigger (`texts_enforce_user_quota`, using UTF-8 `octet_length`), the lookup and context caps (`lookups_enforce_user_cap`, `contexts_enforce_user_cap`), and the lookup-chain shape check (`glossamer_lookup_chain_ok`) repeat the same numbers; `drizzle/0015_drop_sync_state.sql` removed all revision/tombstone sync columns and tables. Per-field length limits are Unicode code points (`char_length` / `charLength`), not UTF-16 units.

| Name | Value | Meaning |
| --- | --- | --- |
| `EDITION` | `en` | Only the English Wiktionary edition is requested. |
| `PAGE_SIZE` | 5000 | Target code points per reader page. |
| `CONTEXT_MAX` | 300 | Max saved context sentence. |
| `MAX_TEXT_CHARS` | 20,000 | Max one source text. |
| `MAX_TEXTS_MB` | 20 | Max total saved texts per user (UTF-8 bytes). |
| `MAX_LOOKUPS` | 10,000 | Max lookup history rows per user. A further row is refused. |
| `LOOKUP_PAGE_SIZE` | 40 | Lookup history rows in one page. |
| `MAX_CONTEXTS` | 10,000 | Max context sentences per user. A further row is refused. |
| `MAX_TITLE_CHARS` | 48 | Title length. |
| `MAX_LANGUAGE_CHARS` | 32 | Language code. |
| `MAX_LANGUAGE_LABEL_CHARS` | 120 | Language label. |
| `MAX_EDITION_CHARS` | 16 | Edition code length. |
| `MAX_SURFACE_CHARS` | 500 | Clicked or typed word stored in history. |
| `MAX_LEMMA_CHARS` | 500 | Settled [lemma](glossary.md#lemma). |
| `MAX_LOOKUP_SENTENCE_CHARS` | 600 | Sentence stored on a history row. |
| `MAX_ID_CHARS` | 64 | Client-generated or deterministic row id (UUIDs are 36; deterministic context ids are 47). Must match `[A-Za-z0-9_-]`. |
| `DEFINITIONS_MAX_MB` | 100 | [LRU](glossary.md#lru) cap on `glossamer-definitions`. |
| `FORM_OF_MAX_DEPTH` | 3 | Auto-followed [form-of](glossary.md#form-of) / [alt-of](glossary.md#alt-of) steps. |
| `WRITE_BATCH` | 500 | Maximum rows inserted in one database statement during import or bring. |
| `ACCOUNT_INBOUND_BURST` / `ACCOUNT_INBOUND_PER_MINUTE` | 100 / 120 | Shared per-user cap across authenticated `Library` and `Account` routes (`rl:account:${userId}` in Redis). If Redis is missing or does not answer, the request is refused with HTTP 503 and the account bucket stays as it is. |
| `DEFINE_INBOUND_BURST` / `DEFINE_INBOUND_PER_MINUTE` | 30 / 60 | Per-[isolate](glossary.md#isolate) cap on `/api/define` and `/api/languages` for one client address. The firewall rule is the cap that holds across isolates. |
| `ACCOUNT_MAX_BODY_BYTES` | 48 MiB | Largest account import or bring body buffered by the server. |
| `SESSION_RECENT_AGE_SECONDS` | 600 | Close account, clear account data, export, and import are accepted only while the session is younger than this. |
| `API_FETCH_TIMEOUT_MS` | 30,000 | Per-attempt deadline for an authenticated `Library` or `Account` fetch. |
| `API_RETRY_DELAY_MS` | 1,500 | Pause before one retry of a transient account API failure (network error, timeout, or 5xx) while online. Up to half of this pause is removed at random. Skipped on 4xx/429, offline, caller abort, import, and clear-account-data. |
| `RETRY_JITTER_RATIO` | 0.5 | Largest share of a retry wait that can be removed at random. |
| `RECONNECT_STEP_MS` | 1,000 | First wait after a library stream fails. Each later failure doubles the wait, up to `RECONNECT_MAX_DELAY_MS`. |
| `RECONNECT_MAX_DELAY_MS` | 60,000 | The wait before the next connection stops growing here, before the random share is removed. This wait does not run while the tab is hidden or the browser is offline. |
| `REALTIME_PING_TIMEOUT_MS` | 75,000 | How long a quiet library stream may sit before the tab opens it again. A random extra of up to `REALTIME_QUIET_JITTER_MS` is added, and the total stays longer than the server's idle ping. |
| `REALTIME_QUIET_JITTER_MS` | 10,000 | Random extra wait before replacing a stream that stayed open and then went quiet. |
| `LOOKUP_FETCH_TIMEOUT_MS` | 20,000 | Per-attempt deadline for `/api/define` and `/api/languages` (client and server). |
| `WIKTAPI_RATE_PER_MINUTE` | 30 | Refill rate of the outbound [token bucket](glossary.md#token-bucket). One Redis bucket for the whole deployment. |
| `WIKTAPI_RATE_BURST` | 8 | Bucket capacity, and the deepest queue on one process. A further caller on that process is refused immediately. |
| `WIKTAPI_RATE_WAIT_MS` | 5,000 | Max wait for a token before HTTP 429, measured from the call. If Redis does not answer, the lookup proceeds. |
| `WIKTAPI_MAX_BODY_BYTES` | 8 MiB | Largest Wiktapi body this server will buffer. |
| `LANGUAGE_LIST_TTL_MS` | 86,400,000 | How long this process reuses a language list without taking a token. |
| `DEFINITION_SCHEMA_VERSION` | 3 | Stale cached entries are dropped and refetched. The browser sends this number as `v` on `GET /api/define`, so an older CDN copy is not reused. Version 3 stores “Old Khmer” for `okz`. Version 2 stored the language name, and that code was stored as `okz`. |
| `LOOKUP_STRIP_DIACRITICS_LANGS` | `ang`, `la` | Request only the [headword](glossary.md#headword) with [diacritics](glossary.md#diacritic) removed. Every other language requests the marked spelling first, then the unmarked spelling. |
| `LOOKUP_ETH_TO_THORN_LANG` | `ang` | Rewrite eth (`ð`, `Ð`) to thorn (`þ`, `Þ`) on each requested form. History still stores the clicked spelling. |

The text quota for each user sums the UTF-8 byte lengths of `title`, `language`, `language_label`, and `content` (`utf8ByteLength` in the browser, `octet_length` in Postgres), compared with 20 MiB. In Postgres, `octet_length` reads each column’s uncompressed length from its row or TOAST header without decompressing stored text. Before a text is inserted or its text fields are updated, `texts_enforce_user_quota` takes an [advisory lock](glossary.md#advisory-lock) for that user until the transaction ends and sums `WHERE user_id = NEW.user_id AND id <> NEW.id`, so in-place edits enforce the 20 MiB cap without double-counting the row’s previous bytes. Lookup history and context sentences use the same kind of per-user advisory lock and a row count: past 10,000 of either kind, a new id is refused and older rows stay.

A guest write over the 20 MiB text quota or the 10,000 lookup cap returns `texts_quota` or `lookups_cap`. A guest lookup still stores the history row when only the 10,000 context cap is full, and it reports `contextError`. The matching signed-in routes currently return HTTP 500 with “Could not save that item.” A signed-in lookup that reaches the context cap rolls the history row back with that same 500. `src/lib/store/libraryParity.test.ts` records these guest and signed-in results.

## Data model

### Browser

Guest preferences live in `localStorage["glossamer.preferences.guest"]` (`{ language, languageLabel, highlighting, palette }`), defaulting to language `?` (“Any”), highlighting on, and palette `"sand"`. If that guest key is missing, the reader still reads `glossamer.preferences`. In addition, `localStorage["glossamer.preferences"]` caches `{ palette }` whenever either guest or signed-in preferences load or change so the inline boot script in `layout.tsx` can apply the active theme before hydration without a flash. Signed-in preferences come directly from `/api/bootstrap` and are saved via `PUT /api/preferences`. Reads during [SSR](glossary.md#ssr) return defaults, so the server-rendered page does not depend on `localStorage`.

The paste form’s `draftLanguage` and `draftLanguageLabel` are form state. Choosing a language (by click or Enter) or submitting the form saves the language preference through the active `LibraryStore`. If a language search has a single hit, that row is highlighted without writing preferences yet.

Browser IndexedDB databases:

- `glossamer-guest` (`src/lib/db/guestDb.ts`, Dexie version 7) — used only when signed out. Versions 1 to 5 stay in the code so a browser that still has earlier guest data can upgrade. Version 6 dropped legacy `definitions`, `deletions`, and `meta` stores and stripped sync metadata from existing guest rows. Version 7 adds the `[language+looked_up_at+id]` index so a history page can be read without loading every row.
- `glossamer-definitions` (`src/lib/db/definitionsDb.ts`, Dexie version 1) — shared public Wiktionary cache used by both guest and signed-in sessions. Holds no personal data, and it remains when the user signs in or out.
- `glossamer-pending-import` (`src/lib/pendingImportPayload.ts`) — one JSON value, the signed-in import file, held only while the user confirms a recent session. The value is removed when the import runs, when the user cancels, when the confirm fails, and when a later page load has no pending import.

| Database / Store | Contents | Evicted automatically? |
| --- | --- | --- |
| `glossamer-guest` → `texts` | `id`, `title`, `language`, `languageLabel`, `content`, `created_at`, `updated_at` | No. An insert or edit over the per-text cap or the 20 MiB total cap is rejected. |
| `glossamer-guest` → `lookups` | `id`, `language`, `edition`, `surface`, `sentence`, `lemma`, `chain` (page titles shown), `status` (`found` \| `not_found`), `looked_up_at`. Indexed by `[language+looked_up_at+id]`. | No. A new row past 10,000 is refused. |
| `glossamer-guest` → `contexts` | `id` (`ctx_<base64url-sha256>`), `language`, `lemma`, `sentence`, `created_at`. Unique on `[language+lemma+sentence]`. | No. A new row past 10,000 is refused. |
| `glossamer-definitions` → `definitions` | Key `[edition+language+headword]`, trimmed JSON, `cached_at`, `accessed_at`, `byte_size`, `schema_version` | Yes. LRU above 100 MB. Never sent to the server. |
| `glossamer-pending-import` → `payload` | The signed-in import file, stored under the key `file`. | Removed when the import runs, the user cancels, or a later page load has no pending import. |

Passage and lookup ids are `crypto.randomUUID()` when created by the app; context ids are computed deterministically from NFC-normalized `(language, lemma, sentence)` via `contextId` (`"ctx_" + 43 base64url chars`). Import and server routes accept an id when it is 1–64 characters of ASCII letters, digits, `_`, or `-` (imported contexts are normalized to their deterministic `contextId`). A lookup that the app inserts has `status: "found"`. `not_found` stays valid on a row that is already stored or imported.

After the first successful recorded lookup in guest mode, the app calls `navigator.storage.persist()` once per page load (`src/lib/storagePersist.ts`). The browser may still refuse, so guest data can disappear if the browser evicts origin storage.

### Server

App tables (`src/lib/server/schema/app.ts`), all keyed by the Better Auth user id:

```mermaid
erDiagram
  user ||--o| preferences : owns
  user ||--o{ texts : owns
  user ||--o{ lookups : owns
  user ||--o{ contexts : owns
  user ||--o{ session : auth
  user ||--o{ account : oauth

  preferences {
    text language
    text language_label
    boolean highlighting
    text palette
    timestamp updated_at
  }
  texts {
    text id
    text title
    text language
    text content
    timestamp created_at
    timestamp updated_at
  }
  lookups {
    text id
    text language
    text surface
    text lemma
    text status
    timestamp looked_up_at
  }
  contexts {
    text id
    text language
    text lemma
    text sentence
    timestamp created_at
  }
```

- `preferences` — primary key `user_id`. Stores `language`, `language_label`, `highlighting`, `palette` (`sand` \| `ash`), and `updated_at`.
- `texts` — primary key `(user_id, id)`, indexed on `(user_id, created_at)`. `CHECK` lengths. `BEFORE INSERT OR UPDATE OF title, language, language_label, content` trigger `texts_enforce_user_quota` takes advisory lock `1` for that user and enforces the 20 MiB UTF-8 cap.
- `lookups` — primary key `(user_id, id)`, indexed on `(user_id, language, looked_up_at)`. `CHECK` lengths and `glossamer_lookup_chain_ok`. `BEFORE INSERT` trigger `lookups_enforce_user_cap` takes advisory lock `2` for that user and rejects a new id past 10,000 rows.
- `contexts` — primary key `(user_id, id)`, unique on `(user_id, language, lemma, sentence)`. `CHECK` lengths. `BEFORE INSERT` trigger `contexts_enforce_user_cap` takes advisory lock `3` for that user and rejects a new id past 10,000 rows.

`ON DELETE CASCADE` from `user.id` removes these rows when the auth user is deleted. That cascade still deletes the library rows when a policy would hide them from `glossamer_app`.

Better Auth’s own tables (`user`, `session`, `account`, `verification`) are in `src/lib/server/schema/auth.ts`. `session` stores `ip_address` and `user_agent`. `account` has columns for the OAuth `access_token`, `refresh_token`, and `id_token`, because that is Better Auth’s table. The hooks for creating and updating an account store null in those three fields, and `drizzle/0008_null_oauth_tokens.sql` clears rows that were already written. The app never reads them. Closing the account still cascades from `user` and removes the row. Clear data does not.

`drizzle/0017_rls.sql` creates the login role `glossamer_app` and enables row-level security on the four library tables. The policies are forced, so owning a table does not skip them. The Neon owner role has `BYPASSRLS`, so the migration connection still skips them. The role password is set on that direct connection, from `GLOSSAMER_APP_PASSWORD`. The migration file does not contain the password.

Row-level security on `texts`, `lookups`, `contexts`, and `preferences` applies to the `glossamer_app` role. Inside a transaction, those tables show and accept only rows whose `user_id` equals `glossamer.user_id`. `withUser` (`src/lib/server/withUser.ts`) sets that value from the signed-in user for the length of the transaction. A library query that omits its `user_id` filter, or that runs with the setting unset, does not return another user's rows. Postgres does not tie the setting to the session cookie. A client with the `glossamer_app` connection string can set any user id, and that role can also read and write the auth tables, which have no policies. The owner connection used for migrations bypasses the policies. Both connection strings are reachable on the public internet. The password in each URL is what keeps other clients out. Restricting which networks can open `DATABASE_URL` and `DATABASE_URL_UNPOOLED` is out of scope because of the cost. Neon charges for that restriction on the Scale plan. For a small database the charge might be a few dollars a month. The deployment would also need Vercel Static IPs, so Neon can allow connections from those addresses. On Pro or Enterprise, Static IPs cost $100 per project per month.

`glossamer_app` has `SELECT`, `INSERT`, `UPDATE`, and `DELETE` on the four library tables and on `user`, `session`, `account`, and `verification`. Library and account routes that read or write the four tables call `withUser` with the signed-in user id. Better Auth still calls `getSql()` (`src/lib/auth.ts`) and does not set `glossamer.user_id`.

```mermaid
flowchart LR
  routes["Library and account routes"]
  withUser["withUser sets glossamer.user_id"]
  auth["Better Auth via getSql"]
  app["glossamer_app on the pooled URL"]
  owner["Owner role on the direct URL"]
  library["texts, lookups, contexts, preferences"]
  authTables["user, session, account, verification"]

  routes --> withUser --> app
  auth --> app
  app -->|"user_id must match the setting"| library
  app -->|"no policies"| authTables
  owner -->|"migrations bypass the policies"| library
  owner --> authTables
```

Definitions are not stored on the server. They can be rebuilt from Wiktapi.

## What leaves the browser

| Destination | When | Payload |
| --- | --- | --- |
| This origin, `/api/define` | Cache miss for a headword | `word`, `lang` (the text’s language code, or `?` for Any), and `v` (the definition cache version). |
| This origin, `/api/languages` | Once per page load | Nothing sensitive. |
| This origin, `/api/bootstrap`, `/api/texts*`, `/api/lookups*`, `/api/contexts`, `/api/preferences` | Signed in: bootstrap, focus refresh, library events, and user creates/edits/deletes | Saved texts, lookup rows (`surface`, `sentence`, `lemma`, `chain`), context queries, and preferences. |
| This origin, `GET /api/realtime` | Signed in, while the tab is open | Session cookie. Each event names a scope and, for a lookup, a language. The passage is not in the event. |
| This origin, `/api/account/bring` | Choosing “Bring” on the first-sign-in prompt | Guest `texts`, `lookups`, and `contexts`. |
| This origin, `/api/account/export` / `/api/account/import` / `/api/account/data` | Export, import, or clear data while signed in, and only while the session is younger than 10 minutes | Export JSON on import; the session cookie on export and clear. |
| Better Auth | Sign-in, sign-out, close account | OAuth redirect. Provider receives Better Auth’s authorization request, not the user’s texts. |
| Wiktapi | Server-side, from the define and languages routes | The looked-up word and optional `lang`. `User-Agent: Glossamer/0.1 (+https://github.com/pjtunstall/glossamer)`. |
| Neon | Server-side | Signed-in library rows, preferences, and Better Auth tables. |

```mermaid
flowchart LR
  browser["Browser"]
  origin["This origin"]
  neon[("Neon")]
  redis[("Upstash Redis")]
  wiktapi["Wiktapi"]
  oauth["OAuth provider"]

  browser -->|"headword only /api/define"| origin
  browser -->|"languages list"| origin
  browser -->|"signed-in CRUD + account routes"| origin
  browser -->|"GET /api/realtime"| origin
  browser -->|"OAuth redirect"| oauth
  origin -->|"word + optional lang"| wiktapi
  origin -->|"glossamer_app: library and auth rows"| neon
  origin -->|"limits and library events"| redis
```

Source texts, and the sentences around clicked words, are personal content. In guest mode they stay in this browser’s `glossamer-guest` IndexedDB. When signed in they are stored in Neon Postgres. They are never sent to Wiktapi — only the individual headword is.

Wiktionary glosses, examples, [IPA](glossary.md#ipa), and inflection forms are shown in the panel and cached locally in `glossamer-definitions`. They are not written to Postgres. Each sense in an entry is numbered from 1, in the order that entry lists the senses.

## Lookup behavior

`normaliseHeadwords` builds the list of candidate [headwords](glossary.md#headword) from the clicked [surface](glossary.md#surface) as follows:

1. The [NFC](glossary.md#nfc) surface.
2. Lowercase, as defined by the language of the text ([`segmenterLocale`](glossary.md#segmenter)). (If the language is Any (`?`), we use the [root locale](glossary.md#root-locale) `und` rather than the browser’s locale.)

If the surface is marked with diacritics [diacritics](glossary.md#diacritic), we also request unmarked forms:

3. The surface with the diacritics removed.
4. The lowercase form with the diacritics removed.

The lookup keeps the first spelling that returns at least one entry. Highlighting and form-of deduplication use this same lowercase.

For Latin (`la`) and Old English (`ang`), Wiktapi indexes headwords without diacritics, so, when the passage’s chosen language is one of these, we only send 3 and 4. For Old English, Wiktapi normalizes eth to thorn, so we convert `ð` to `þ`, and `Ð` to `Þ`. The history row still stores the clicked spelling.

When the passage’s chosen language is Any (`?`), the define route omits Wiktapi’s `lang` filter and keeps entries for every language. The word response does not name those languages. The server then requests `/definitions` for the same spelling and copies each entry’s language and part of speech onto it. The panel shows that language name above the headword.

Latin and Old English forms with diacritics are sent, of necessity, when the language chosen for the passage is Any (`?`), since we cannot know, in advance the language of the word itself. Unfortunately, we cannot convert Old English eth to thorn for a passage with language Any (`?`) as that would interfere with the rules for other languages, such as Icelandic and Faroese.

```mermaid
flowchart TD
  surface["Clicked surface NFC"] --> lower["Lowercase in text locale"]
  lower --> langKind{"Language?"}
  langKind -->|"la"| stripFirst["Strip diacritics before request"]
  langKind -->|"ang"| angRequest["Strip diacritics and rewrite eth to thorn"]
  langKind -->|"other / Any"| marked["Request marked spelling"]
  stripFirst --> try["Try candidates in order"]
  angRequest --> try
  marked -->|miss| unmarked["Request unmarked spelling"]
  marked -->|hit| win["First non-empty entry wins"]
  unmarked --> try
  try --> win
  win --> formOf{"Single form-of / alt-of target?"}
  formOf -->|"yes, depth < 3"| follow["Auto-follow next page"]
  follow --> formOf
  formOf -->|"several targets"| links["Show lemma links"]
  formOf -->|"no / depth done"| settle["Settle lemma = last opened page"]
```

A hit is followed automatically when every `form_of` and `alt_of` across its entries names a single next word, up to three steps. `runLookup` fetches one page at a time. After each hit, `decideChainPage` (`src/lib/lookup/chain.ts`) decides whether to follow that one target, stop on several targets, settle, or leave a further target as a link when the depth cap is reached. If the next page is missing, that target stays as a link and the pages already opened stay on screen. If there are several targets, they become links, and the history row’s lemma stays null until the user opens one. Opening a link fetches that word and appends it. The app does not follow further on its own. The next targets stay as links, and the lemma recorded for the click is the word that was opened. While that fetch runs, the panel says “Looking up” and names the word. When a lookup has opened more than one page, the definitions column aligns the last page with the top of the column, just under the History button. Pages opened earlier stay above it. If the last page is shorter than the column, empty space below it keeps that page at the top. If the link fails, the entries that are already open stay, and the error is shown on that link. If the chain is still a single form-of when the depth runs out, that further target stays in `pendingLemmas` as a link. The stored lemma is the last page that was opened. The history row stores that chain: the page titles, in order.

Network errors, timeouts, HTTP 429, and a genuine miss are not written to history or to the [session cache](glossary.md#session-cache). A follow-up fetch that hits a network error, a timeout, or HTTP 429 is also a lookup error, even after the first page has opened. The panel shows an error with a Try again button, or the miss with a field for another form. Try again calls `runLookup` again. Try again skips the session cache, and so does submitting a word from the search or from “Try another form”. “Try another form” displays and highlights the word that was submitted. That word is recorded only when it is found.

`fetchDefine` keeps an in-memory session cache of hits only, for the lifetime of the page. An empty 404 is not stored there. Empty responses, overlong responses, and error responses from `/api/define`, including 400, 429, 502, and 504, use `Cache-Control: no-store`. Successful definitions use `Cache-Control: public, s-maxage=86400, stale-while-revalidate=604800`. An Any response that still has no language name is shown, and it is not stored in the session cache, in `glossamer-definitions`, or at the CDN. A define request that does not finish within `LOOKUP_FETCH_TIMEOUT_MS` (20 seconds) fails once. The panel clears “Looking up…”, shows the error and Try again, and writes nothing. The server answers 504 with `no-store`. Try again is the only retry. The Wiktapi token bucket waits at most 5 seconds from the moment the lookup asks for a token, then returns 429. That wait is not a retry. The bucket is stored in Redis and shared by every running copy. A caller beyond the burst of 8 on that process is refused immediately and does not join the queue. If Redis does not answer, the lookup proceeds without waiting. The route answers 400, and does not take a token, when the word is longer than 500 code points, or when a language code other than Any is longer than 32.

Found definitions are written to `glossamer-definitions` under the Wiktapi page title (`entry.word`) and also under the headword that was requested, so the next lookup of the clicked surface finds the hit immediately. The session cache, `glossamer-definitions`, and the CDN store hits only.

The context sentence (`contextSentenceForOffset`) is the `Intl.Segmenter` sentence that contains the click, when that sentence is at most 300 code points. Otherwise it is a window of 300 code points around the word, cut on spaces and never inside a [surrogate pair](glossary.md#surrogate-pair). That string is stored on the history row (clamped to 600 code points). When a lemma is settled and the sentence is non-empty, the 300-code-point sentence is also stored in `contexts` under its deterministic `contextId(language, lemma, sentence)` if that triple is new. On the server (`POST /api/lookups` and `PATCH /api/lookups/[id]`), the context insert runs inside a savepoint so hitting the 10,000-row context cap sets `contextError` without failing the lookup itself. A miss gets neither a history row nor a context row. A header search stores an empty sentence when the word is found, and an empty sentence is not inserted into `contexts`.

Clicking a history row (`reopenHistoryLookup`) does not insert a row. A stored chain is fetched title by title, so a two-step open comes back as the same entries. An older row with no chain still opens: the app requests the surface, then the stored lemma, and a direct form-of target when that target matches the lemma under the case fold of the text’s language. A `not_found` row that is already stored (from an earlier session or an import) is still listed, dimmed. Clicking it fetches again; a hit calls `store.promoteLookup`, updating that same row in place to `found` with the settled lemma and chain and storing its context sentence if applicable. A repeated miss leaves that row as it is. If the row’s lemma is set, saved context sentences are loaded via `store.listContexts`.

Removing a text (`store.deleteText`) deletes that text row only. `GuestStore.deleteText` removes the row by id. A signed-in delete sends the millisecond `updated_at`, and `DELETE /api/texts/[id]` keeps the row when that stamp is stale. The reader drops that text when the remove dialog is confirmed, and then the store deletes the row. If the delete fails, that text comes back and the page shows the error. A text list that was already loading does not bring the text back while the delete is still running. Lookup history and context sentences for that language stay, including rows that came from other texts. If another text was open, it stays; if the removed text was open and other texts remain, the last remaining row in `created_at` order opens; if the library is empty, the paste form opens. Deleting a history row (`store.deleteLookup`) drops that row from the list on click, and then removes the lookup. The same transaction asks `contextSentenceStillUsed` (`src/lib/contextStillUsed.ts`) whether a remaining lookup in that language still names the same clamped sentence. The matching `contexts` row is removed when that check is false. If the delete fails, the row comes back and the page shows the error. A history list that was already loading does not bring the row back while the delete is still running.

## Storage and network model

```mermaid
flowchart TD
  action["User action in UI"] --> store{"Active LibraryStore"}
  store -->|"signed out (GuestStore)"| guest["Dexie glossamer-guest + localStorage"]
  store -->|"signed in (AccountStore)"| api["apiFetchJson (30s timeout)"]
  api --> ok{"2xx?"}
  ok -->|yes| update["Update React state + BroadcastChannel"]
  ok -->|"4xx / 429 / offline / retry:false"| err["Return StoreError (limit, unauthorized, rate_limited, network)"]
  ok -->|"network / timeout / 5xx while online"| wait["Wait up to 1.5s, retry once with same client UUID"]
  wait --> retryOk{"2xx?"}
  retryOk -->|yes| update
  retryOk -->|no| err
```

1. **Symmetry via `LibraryStore`.** `GuestStore` and `AccountStore` implement the exact same `LibraryStore` methods (`bootstrap`, `listTexts`, `createText`, `updateText`, `deleteText`, `listLookups`, `recordLookup`, `promoteLookup`, `deleteLookup`, `listContexts`, `savePreferences`, `exportAll`, `importAll`, `clearAll`), returning typed `StoreResult<T>` values (`{ ok: true, value }` or `{ ok: false, error }`). Hooks (`useLibrary`, `useLookup`, `useAccount`) do not branch on IndexedDB vs HTTP internals except where a signed-in confirmation or the bring prompt on first sign-in applies. Field clamps, title allocation, context ids, and `contextSentenceStillUsed` are shared. IndexedDB writes stay in `guestStore.ts`. Postgres writes stay in the route handlers. Title uniqueness, `updated_at` on delete, and cap failures still differ as described above.
2. **Idempotent writes and bounded transient retry.** When signed in, `AccountStore` mints a UUID on the client before calling `POST /api/texts` or `POST /api/lookups`. `apiFetchJson` sets a 30-second deadline (`API_FETCH_TIMEOUT_MS`). If a call fails due to a transient network error, timeout, or HTTP 5xx while `navigator.onLine` is true, `apiFetchJson` waits and retries once with the same request body and UUID. The wait is `API_RETRY_DELAY_MS` (1,500ms), and up to half of it is removed at random (`RETRY_JITTER_RATIO`), so tabs that fail together do not retry together. Server `POST /api/texts` and `POST /api/lookups` use `ON CONFLICT (user_id, id) DO NOTHING` and return the existing row with HTTP `200`, so a retry after an ambiguous drop never duplicates a text or lookup. HTTP 4xx, HTTP 429, caller aborts, offline browsers, `POST /api/account/import`, and `DELETE /api/account/data` are not retried.

### Cross-device library events

A signed-in change is committed to Postgres, then the route publishes a [library event](glossary.md#library-event) (`emitLibraryChange` in `src/lib/realtime/libraryEvents.ts`). Guest rows stay in this browser. Signed-in rows stay in Postgres. Another device receives a library event for that write. The app does not copy those rows into a per-user IndexedDB database, and the Postgres tables do not keep a revision of each row for later sync.

The event name is `library.changed`. It names a scope and, for a lookup, a language. The row itself is loaded by the GET that follows. The passage stays out of the event. A text or library event reloads `GET /api/texts`, which returns every passage. That download is the same one a same-browser tab already does on `BroadcastChannel`.

The publish runs only after the Postgres commit has succeeded. If Redis is missing or the publish throws, the error is logged and the write’s HTTP status is unchanged. The other device still has `BroadcastChannel` and the focus refresh. A retried `POST` that hits `ON CONFLICT DO NOTHING` may publish again. A second reload of the same rows is harmless.

| Scope | Published after | Receiver reloads |
| --- | --- | --- |
| `texts` | `POST /api/texts`, `PATCH /api/texts/[id]`, `DELETE /api/texts/[id]` | `GET /api/texts`, then the first page of lookups for the open text’s language |
| `lookups` | `POST /api/lookups`, `PATCH /api/lookups/[id]`, `DELETE /api/lookups/[id]` | The first page of `GET /api/lookups?lang=` when the open text uses that language, then context sentences for the open lemma if that panel is showing |
| `preferences` | `PUT /api/preferences` | `GET /api/preferences` |
| `library` | `POST /api/account/import`, `POST /api/account/bring`, `DELETE /api/account/data`, and Better Auth `beforeDelete` on close account | Texts, the open language’s lookups, and preferences |

A lookup write publishes `lookups` with that row’s language. A text whose language changed publishes `texts`. After that text reload, the receiver reloads history for the text that is open. A dictionary miss, a text save that changes nothing, and a definition written only to `glossamer-definitions` publish nothing. A lookup delete that removes no row publishes nothing.

```mermaid
flowchart LR
  write["Account route commits to Postgres"] --> emit["Publish on user channel"]
  emit --> redis["Redis stream append and publish"]
  redis --> broker["GET /api/realtime on the instance that holds the other tab"]
  broker --> browser["SSE event"]
  browser --> refetch["Existing GET for texts, lookups, or preferences"]
```

One signed-in tab keeps a chain of `GET /api/realtime` requests. The client in `src/lib/realtime/browserClient.tsx`, mounted from `RealtimeRoot`, sends the session cookie (`withCredentials: true`). `useRealtime` subscribes only while there is a session user id, on `user:` plus that id. Each request stays open until about two seconds before the 300 second limit (`maxDuration` on the route and `maxDurationSecs` on the Realtime client). The handler then tells the browser to open the next request. The next request can land on a different instance. Redis does not start an idle instance. An event published while nobody is subscribed waits in the stream.

On start the route opens Upstash’s subscribe stream for the channel. Redis pushes each publish down that stream, and the route writes it to the browser. Tabs that share an instance share one Redis subscription per channel. `@upstash/realtime` does this. The app adds the event schema, the session check, the publishes, and the reload. Realtime uses the Redis database already set as `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`.

The route calls `requireAccountAuth`, which calls `readAccountSession` again. The proxy has already accepted the session. The connection is allowed only when every requested channel is exactly `user:` plus that user id. A missing session is HTTP 401. `default`, an empty channel list, and another user’s id are HTTP 403. Signed-out tabs do not open the stream. The browser does not receive the Redis token. On a grant, `GET /api/realtime` takes one token from the account rate limit per connection, including each reconnect. It does not take a token per event. If Redis is missing or does not answer, `requireAccountAuth` returns HTTP 503 and the account bucket stays as it is. The stream does not start. A library route gets that same 503 before it reads or writes.

The cursor is the Redis stream id of the last applied event, a value Redis assigned, such as `1712345678901-0`. The client keeps it in memory and sends it on the next request as `last_ack_<channel>`. The new instance reads the stream strictly after that id. It keeps no separate record of earlier deliveries.

The route subscribes before it reads the stream. Publishes that arrive during the read sit in a buffer. The route sends the replay, then forwards each buffered event that is still new. Every event is kept across that switch.

The first request of a visit has no Redis id. The client sends its own clock as `last_ack_<channel>`. The route starts the replay after that value and does not replay earlier entries. When the stream reports that it is up after having been down, including that first connection, the tab reloads texts, the open language’s lookups, and preferences. A later request sends the Redis id once it has one, and the replayed events are applied. A failed stream passes through `disconnected`, so those three reloads run again when the stream returns. A failed replay is the same reload. The reconnect about two seconds before the 300 second limit opens the next request with the cursor the tab already has, and the replay fills that gap. If Redis has already dropped events older than the cursor, the read returns the entries it still has. The focus refresh reloads texts, the open language’s lookups, and preferences. When the newest history page matches the list on screen, that list stays in place, including any older pages. When that page differs, the list shows the newest page.

The stream keeps the newest 500 events. Each publish sets the key to expire one day later. A quiet channel disappears after a day. A busy one keeps the newest 500.

`serializeText` returns `updated_at` as milliseconds (`Date.getTime()`). A `PATCH` or `DELETE` of a text must send that integer, the value loaded into the form. The write proceeds only when the stored timestamp’s millisecond equals it (`updatedAtMatches`). The update or delete then matches the timestamp the transaction just read, so a concurrent write between the check and the write still conflicts. A match stores the edit and sets `updated_at` to now, or deletes the row, then publishes `texts`. No match leaves the row as it is and returns HTTP 409 with the current text and “This passage was changed on another device.” A missing row on `PATCH` returns 404. A missing row on `DELETE` returns `{ ok: true }` and publishes nothing.

On 409 the saving tab discards the draft, closes the form, and shows the returned passage. Until the user saves, an incoming `texts` event reloads the list and leaves the draft, including that original millisecond. A delete from the other device, while this draft is open, leaves the draft in place. If that reload has already dropped the row from the list, saving writes a new text. If the row is still listed, the save sends the old millisecond.

Creating a text has no base version. A new lookup row does not conflict with another device’s new lookup row. Preferences stay last write wins. Promoting or deleting a lookup stays last write wins. The `lookups` event reloads that language’s history, so the other device sees the survivor. A promote returns 404 when another device has already deleted that row, and this tab shows that error.

The stream is open only while `AccountStore` is active. When an event arrives, the tab ignores the reload if the active store has changed since the subscription. The focus refresh uses the same check.

- `texts` and `library` replace the text list from `GET /api/texts`. The open id stays if that row is still there. If it is gone and other texts remain, the last text in `created_at` order opens. If none remain, the paste form opens. History for a missing open id is cleared, and the text that opens next loads the first page of its language. If a lemma panel is showing, its context sentences reload with that history page.
- `lookups` loads the first page of that language’s history when the open text uses that language. Another language leaves the open history as it is.
- `preferences` applies palette and highlighting immediately. It applies language only while the paste form is closed, so an open draft keeps the language the user is editing.

The tab that just wrote already has the response body. The event it receives for its own write causes a second reload of the same lists.

A library request that returns unauthorized refetches the session. When the stream fails, the tab closes it and opens it again. The wait starts at 1 second. Each later failure doubles it, up to 60 seconds. Up to half of each wait is removed at random, so the tabs do not reconnect together. The attempt count stays through each failed try. A stream that opens starts the count over. Dropping the last subscription clears the count too. The wait does not start while the tab is hidden or the browser is offline. When the tab is visible and the browser is online again, that try starts at once. A stream that is already open stays open while the tab is hidden. The first failed try refetches the session. Further failures before the next successful open skip that refetch. If the tab becomes visible after a failed try and before the stream opens, the tab refetches the session again. When the session is gone, the shell switches to the guest library and the stream stops. A 503 leaves the account bucket as it is. A stream that stays open and then goes quiet is opened again after 75 seconds plus a random extra of up to 10 seconds. The library is reloaded from events, from a reconnect, and from the focus refresh.

Mutations in one tab still broadcast on `BroadcastChannel("glossamer.library")` (`src/lib/db/tabSignal.ts`), so other tabs in this browser reload texts and history when Redis is down. That channel stays in this browser profile. Guest tabs use it too. `reloadLibraryLists` in `useLibrary` is the shared reload for a `BroadcastChannel` message, a library event, and the focus refresh. Each path still asks for the same lists as before. A signed-in tab that regains focus or visibility reloads texts, the open language’s lookups, and preferences while the paste form is closed, at most once every 30 seconds (`FOCUS_REFRESH_INTERVAL_MS`). When the newest history page matches the list on screen, that list stays in place. When it differs, the list shows the newest page. Define, languages, and auth routes are unchanged.

## Auth lifecycle

```mermaid
flowchart TD
  signedOut["Signed out (GuestStore)"] -->|OAuth| session["Session active (AccountStore)"]
  session --> cleanup["Best-effort delete legacy glossamer-user-{id} DB"]
  cleanup --> boot["GET /api/bootstrap"]
  boot --> newAccount{"New account within 60s and guest rows?"}
  newAccount -->|yes| prompt["SignInSyncDialog"]
  newAccount -->|no| show["Show the account library"]
  prompt -->|bring| bring["POST /api/account/bring → clear glossamer-guest → reload"]
  prompt -->|leave| leave["Stay signed in; glossamer-guest stays"]

  signedIn["Signed in"] -->|sign out| signOut["signOut() → GuestStore; an open draft stays"]
  signedIn -->|export| exportData["GET /api/account/export (recent session)"]
  signedIn -->|import| importData["POST /api/account/import (recent session)"]
  signedIn -->|clear data| clear["DELETE /api/account/data (recent session)"]
  clear --> staySignedIn["Reset account library + prefs, stay signed in"]
  signedIn -->|close account| close["Better Auth deleteUser (recent session, cascade)"]
  close --> resetGuest["Switch to GuestStore, reset prefs"]
```

Bringing guest data in (`POST /api/account/bring`, planned by `planGuestBring` in `src/lib/server/bringGuest.ts`) copies this browser’s texts, lookups, and context sentences into an account that has none of those rows yet. The copy runs in one Postgres transaction under per-user advisory locks `(1, 2, 3)`.

```mermaid
flowchart TD
  choose["Bring into account"] --> post["POST /api/account/bring"]
  post --> plan["planGuestBring checks rows and caps"]
  plan -->|over a cap or invalid body| refuse["400; glossamer-guest stays"]
  plan -->|ok| empty{"Account already has a text, lookup, or context?"}
  empty -->|yes| refuse
  empty -->|no| write["Insert the rows under locks 1, 2, and 3"]
  write --> clear["Clear glossamer-guest and reload"]
```

- The server writes only when the account has no text, lookup, or context sentence. If any of those rows exist, the request is refused, nothing is written, and `glossamer-guest` stays in the browser.
- Invalid rows are left out. A row with a missing id, or an id that appears twice in the payload, is stored under a new id. A title that appears twice in the payload is stored with a numeric suffix.
- Each context sentence is stored under the deterministic `contextId` for its language, lemma, and sentence. A repeated sentence in the payload is stored once. Bring keeps the first matching row in payload order, including that row’s `created_at`.
- The 20 MiB UTF-8 text quota and the 10,000-row lookup and context caps are checked on the payload before any write. If a cap would be exceeded, the request is refused and `glossamer-guest` stays in the browser.

## Import and export

`parseExportPayload` checks `version === 1` and validates every item and total cap (per-text 20,000 code points, 20 MiB total UTF-8 text quota, 10,000 lookups, 10,000 contexts) before any database write. If a cap is exceeded, nothing is deleted or imported and the note names the limit. Invalid ids, bad statuses, and empty required fields are skipped and reported; valid contexts are normalized to deterministic `contextId`s and deduplicated by `(language, lemma, sentence)` keeping the earliest `created_at`. Import refuses a file that holds one passage over the per-text cap. Bring skips that passage and keeps the rest of the payload. Shared payload helpers live in `src/lib/db/libraryPayload.ts`. `importPayloadPolicy` and `bringPayloadPolicy` keep the two skip, mint, and refuse rules apart.

```mermaid
flowchart TD
  file["Export JSON file"] --> parse["parseExportPayload version 1 + caps"]
  parse -->|cap exceeded / invalid| refuse["Nothing imported"]
  parse -->|ok| signed{"Signed in?"}
  signed -->|no| guestTx["One IndexedDB tx on glossamer-guest: replace texts/lookups/contexts"]
  guestTx --> guestPrefs["Apply file preferences to localStorage if present"]
  signed -->|yes| confirm["User confirms replace"]
  confirm --> recent{"Session younger than 10 minutes?"}
  recent -->|no| reauth["Store the file in glossamer-pending-import, then OAuth"]
  reauth --> api["POST /api/account/import"]
  recent -->|yes| api
  api --> age{"Server: session younger than 10 minutes?"}
  age -->|no| denied["HTTP 403; stored rows stay"]
  age -->|yes| serverTx["One Postgres tx under locks 1, 2, and 3: replace texts, lookups, and contexts"]
  serverTx --> reload["Reload the account library in the UI"]
```

- **Signed out (`GuestStore.importAll`):** Clears `texts`, `lookups`, and `contexts` in `glossamer-guest` and inserts the parsed rows in one IndexedDB transaction. `glossamer-definitions` stays as it is.
- **Signed in (`AccountStore.importAll` → `POST /api/account/import`):** After the user confirms, the browser sends the export JSON to the server (`retry: false`) only while the session is younger than 10 minutes. If the session is older, the chosen file stays in `glossamer-pending-import` and the request runs after OAuth returns a recent session. The server checks that window again. An older session is HTTP 403, and every stored row stays as it is. On a recent session, one Postgres transaction under advisory locks `(1, 2, 3)` deletes existing `texts`, `lookups`, and `contexts`, inserts the imported rows in `WRITE_BATCH` (500) chunks, and upserts `preferences` when the file includes them.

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
  fetch -->|ok| any{"Any, and entries have no language?"}
  any -->|no| trim["trimWordResponse"]
  any -->|yes| defs["Second token, GET /definitions"]
  defs -->|labels copied| trim
  defs -->|failed or misaligned| unlabeled["HTTP 200 no-store, no language name"]
  trim --> ok["HTTP 200 public cache headers"]
```

`fetchTrimmedWord` waits for a token from the shared Redis bucket, then `GET {WIKTAPI_BASE_URL}/v1/en/word/{encodeURIComponent(word)}` with an optional `?lang=`. The base URL comes from the environment and must be an absolute URL without a trailing slash. The word is a single encoded path segment, so it cannot introduce extra path segments. `lang` is passed through as a query parameter. The define route does not check `lang` against the language list. Any is the only special case: a blank value or `?` omits `lang`. The route answers HTTP 400, and does not take a token, for an empty word, for a word longer than 500 code points, or for a language code other than Any that is longer than 32 code points.

Outbound calls to Wiktapi share that token bucket, and every running copy draws from it. `/api/define` and `/api/languages` are also capped on the way in, per client address, on that isolate. That inbound cap is local to the isolate. How those layers combine with the Vercel Firewall rule is under [Rate limiting](#rate-limiting). An abort at the deadline is a 504. An abort that the caller requested is not reported as a timeout.

The upstream fetch uses `redirect: "error"` and stops reading at `WIKTAPI_MAX_BODY_BYTES` (8 MiB). A redirect, a body over that cap, a timeout, or malformed JSON becomes an error response with `Cache-Control: no-store`. A timeout is 504. The others are 502.

`trimWordResponse` keeps part of speech, language, and senses (raw glosses if present, otherwise glosses; tags; `form_of`; `alt_of`; links; examples), plus IPA, rhymes, and forms. It drops forms tagged `table-tags`, `inflection-template`, or `class`. It drops anything else in the upstream JSON, such as categories and translations. If `lang` was requested, entries whose `lang_code` differs are dropped.

The word route no longer includes `lang`, `lang_code`, or `pos`. For Any, when an entry has no `lang_code`, the server takes a second token and requests `GET {WIKTAPI_BASE_URL}/v1/en/word/{word}/definitions`. That list follows the same order as the word entries. The server copies `lang_code`, the label from the language picker, and `pos` when both lists have the same length and each pair has the same number of senses. A chosen language does not make this second request. If the definitions request fails, or the lists do not match, the word entries are still returned without a language name, and the response uses `Cache-Control: no-store`. The browser shows that result and does not store it, so the next lookup tries again.

A 404 from Wiktapi becomes `{ entries: [] }` and HTTP 404 from this app, with `Cache-Control: no-store`. A request that does not finish within `LOOKUP_FETCH_TIMEOUT_MS` becomes HTTP 504 with `Cache-Control: no-store`, and is not retried. A malformed or oversized body becomes HTTP 502. An upstream 429 is passed through. Other upstream 5xx responses become 502. Other 4xx responses are forwarded. A definition that includes those language names, and every lookup for a chosen language, uses `Cache-Control: public, s-maxage=86400, stale-while-revalidate=604800`.

`/api/languages` keeps a copy in this process for `LANGUAGE_LIST_TTL_MS` (24 hours). Serving that copy takes no token. One refresh in flight takes one token from the same bucket as define, and other callers wait for that refresh. A failed refresh keeps the previous list. With no previous list, the Wiktapi error is returned. The list keeps a code when the code matches a conservative pattern for Latin tags, has at least one entry, and is not `unknown`, `mul`, `mult`, `inter`, or `conv`. Labels come from a small override table, then from `Intl.DisplayNames`, then from the Wiktapi name if that name looks like Latin text, and otherwise from the code itself. Old Khmer (`okz`) is in the override table. DisplayNames returns that code unchanged, and the Wiktapi name is not Latin text.

## Rendering and page model

```mermaid
flowchart TD
  content["Full passage"] --> sentences["Intl.Segmenter sentences"]
  sentences --> pack["Pack into ~5000 code-point pages"]
  pack --> page["Current page: absolute start + end"]
  page --> words["segmentWords in text language"]
  words --> buttons["Word buttons: data-word, data-start"]
  buttons --> handler["One click handler"]
  handler --> abs["page.start + data-start"]
  abs --> lookup["Lookup + context sentence"]
```

`paginateText` splits the text on `Intl.Segmenter` sentences and packs those sentences into reader pages of about 5,000 code points. Each page starts where the previous page ended, so a gap between sentences, including a blank line, stays on one of the two pages. Offsets are absolute positions in the full text. A sentence longer than 5,000 code points is split on whitespace anyway, and that split never cuts a surrogate pair. `segmentWords` tokenises the current page in the language of the text (`und` when the language is Any). If `Segmenter` is missing, it falls back to a regex for Unicode letters. `lang` and `dir` are set on the page. `dir` is `rtl` for a fixed set of language codes: Arabic, Hebrew, Persian, Urdu, Yiddish, Pashto, Sindhi, Uyghur, Dhivehi, Central Kurdish, and Syriac. `data-script` selects a set of fonts that the app hosts itself (Literata for Latin, Cyrillic, and Greek; Noto for Arabic, Hebrew, Devanagari, and Thai). CJK uses fonts that are already on the device.

The reader attaches one click handler. It reads `data-word` and `data-start` from the button. `data-start` is an offset into the page, added to the page’s absolute start. Highlighting folds case in the language of the text.

### Reader addresses

The shell layout stays mounted while the reader address changes. The header and the definitions column stay with it, so an open lookup remains when you turn a page or open About. The passage stays in the browser. The shell reads the address and draws that page. `/info` renders About, and `/legal` renders the legal notice, both in the reader column. The shell draws the close control above those articles.

| Address | What the reader shows |
| --- | --- |
| `/` | The paste form, when no passage is open. After the library loads a passage and the form is closed, `/` is replaced by that passage’s first page. |
| `/info` | About Glossamer. |
| `/legal` | The legal notice. |
| `/t/{id}` | Redirects to page 1 of that passage. |
| `/t/{id}/{page}` | One page of a saved passage. `page` starts at 1. `id` is the text id. |

Back and Forward move among those addresses. The pager, the text switcher, About, and the legal notice each add a history entry. If this tab opened the notice, Close uses Back. If you opened `/info` or `/legal` directly, Close replaces that address with the open passage.

The paste form and the edit form stay on the passage address. When no passage is open, the form uses `/`. Moving to a different passage page closes the form. A save that starts from `/` replaces that entry with the new passage.

When the library has loaded and the passage id in the address is missing, the address becomes the open passage, or `/` while the form is up. A page number past the end becomes the last page. An id that the library would refuse becomes `/`, or the open passage when one is available.

The passage and the dictionary text are rendered as React text nodes. Markup in them is shown as characters. The app does not use `dangerouslySetInnerHTML`. External links use `target="_blank"` and `rel="noreferrer"`.

## Call graphs

### Page load

The document renders the header, with the logo spinning, and no sentence. The sentence waits 200ms. A guest load that is still up says “Checking for saved texts…”. A signed-in load says “Loading saved texts…” as soon as the session is known, before bootstrap returns. A load that finishes within 200ms shows neither line. Neither line is in the server HTML.

```mermaid
flowchart TD
  page["Shell layout"] --> shell["AppShell"]
  shell --> session["useSession → GET /api/auth/get-session"]
  shell --> langs["useLanguages → GET /api/languages"]
  session --> mode{"Signed in?"}
  mode -->|no| guestBoot["GuestStore.bootstrap(); stay on Checking"]
  mode -->|yes| loading["Loading saved texts…"]
  loading --> acctBoot["GET /api/bootstrap via readAccountSession and requireAccountAuth"]
  acctBoot --> guestCheck{"New account within 60s and guest rows?"}
  guestCheck -->|yes| prompt["SignInSyncDialog (Bring / Leave)"]
  guestCheck -->|no| ready["Show app"]
  guestBoot --> ready
  prompt --> ready
```

### Paste or edit a text

```mermaid
flowchart TD
  form["handleSubmit"] --> cap{"content ≤ 20_000 code points?"}
  cap -->|no| err["form error"]
  cap -->|yes| which{"Row still in this library?"}
  which -->|unchanged| noop["Close the form"]
  which -->|changed| update["store.updateText"]
  which -->|"missing, or update not_found"| create["store.createText in the active library"]
  update --> saved["Save language preference"]
  create --> saved
```

### Click a word

```mermaid
flowchart TD
  reader["ReaderPage click"] --> word["handleWordClick"]
  word --> sentence["contextSentenceForOffset"]
  word --> run["runLookup"]
  run --> norm["normaliseHeadwords"]
  norm --> hit["fetchFirstHit → fetchDefine"]
  hit --> mem{"session cache?"}
  mem -->|hit| doneCache["return cached JSON"]
  mem -->|miss| idb{"glossamer-definitions IndexedDB?"}
  idb -->|hit| doneCache
  idb -->|miss| api["GET /api/define"]
  api --> putDef["putCachedDefinition + LRU evict if non-empty"]
  run --> follow{"decideChainPage after each hit"}
  follow -->|one target, depth < 3| hit
  follow -->|several| links["pending lemma links"]
  run -->|found| rec["store.recordLookup (lookup + deterministic context)"]
  rec -->|"guest"| persist["requestPersistentStorage"]
  run -->|"not_found or error"| showMiss["show it, write nothing"]
  links --> open["handleOpenLemma → openLemmaLink → store.recordLookup"]
```

### Delete, export, import, clear

```mermaid
flowchart TD
  rmText["confirmRemoveActiveText"] --> hide["Reader drops the text"]
  hide --> delT["store.deleteText"]
  delT -->|fails| back["Put that text back"]
  rmHist["handleDeleteHistory"] --> hideHist["History drops the row"]
  hideHist --> delL["store.deleteLookup (also prunes orphan context)"]
  delL -->|fails| backHist["Put that row back"]
  exp["handleExport"] --> expWho{"Signed in with an old session?"}
  expWho -->|yes| expReauth["OAuth confirm, then export"]
  expWho -->|no| expCall["store.exportAll → JSON download"]
  expReauth --> expCall
  imp["handleImportFile"] --> parse["parseExportPayload"]
  parse --> ask{"signed in?"}
  ask -->|no| impGuest["GuestStore.importAll"]
  ask -->|yes| impAcct["Confirm, then a recent session, then POST /api/account/import"]
  clear["Clear data"] --> clearCall["GuestStore.clearAll or DELETE /api/account/data"]
  close["Close account"] --> delUser["Better Auth deleteUser (cascade)"]
```

### Account request

`readAccountSession` is the shared check. Next.js runs `src/proxy.ts` before the handler and calls the check for every `/api` path except the three public ones. The proxy then drops the session. It has no way to hand `user.id` to the handler, so the handler loads the session again. `requireAccountAuth` passes `user.id` into the query and takes one account token on a grant. When that store is missing or does not answer, the check returns HTTP 503, the account bucket stays as it is, and the route does not read or write the library. Clear data checks that the session is recent, then deletes, and leaves the account token unused. Export and import check that the session is recent, and only a recent session takes one account token.

```mermaid
flowchart TD
  req["/api request"] --> proxy["src/proxy.ts"]
  proxy --> pub{"Public path?"}
  pub -->|"define, languages, auth"| open["Handler runs"]
  pub -->|other| gate["readAccountSession"]
  gate -->|bad Origin| deny403["403, session not loaded"]
  gate -->|no user| deny401["401, handler does not run"]
  gate -->|session| again["Handler calls readAccountSession again"]
  again --> which{"Which route?"}
  which -->|"bootstrap, library JSON, bring, realtime"| limited["requireAccountAuth"]
  limited -->|grant| query["Query uses user.id"]
  limited -->|store down| deny503["503, bucket stays as it is"]
  which -->|"export and import"| recentLimited["Recent session, then one account token"]
  recentLimited --> query
  which -->|"DELETE /api/account/data"| recent["Recent session, then delete this user's rows"]
```

## Rate limiting

Limits sit in four places. The [Vercel Firewall](#vercel-firewall) has one Hobby rule, shared across the deployment. Authenticated account/library routes and the outbound Wiktapi bucket keep their counters in Redis, so every running copy uses the same numbers. Define and languages also have a token bucket in the process, one per serverless isolate. Better Auth has its own limiter on `/api/auth/*`, also per isolate. The numbers are in the [Configuration](#configuration) table (`ACCOUNT_INBOUND_*`, `DEFINE_INBOUND_*`, `WIKTAPI_RATE_*`).

```mermaid
flowchart TD
  client["Client request"] --> proxy["src/proxy.ts"]
  proxy --> path{"Path?"}
  path -->|"/api/define or /api/languages"| fw["Vercel Firewall: 120 / 60s / IP"]
  fw --> defineIn["Inbound DEFINE bucket per isolate / IP"]
  defineIn --> out["Outbound Wiktapi bucket in Redis"]
  out --> upstream["Wiktapi"]
  path -->|"/api/auth/*"| authLim["Better Auth limiter per isolate"]
  authLim --> authH["Better Auth handlers"]
  path -->|"Every other /api path"| gate["readAccountSession"]
  gate --> kind{"Handler"}
  kind -->|"bootstrap, library JSON, bring, realtime"| acctIn["ACCOUNT bucket in Redis / user"]
  acctIn -->|grant| handler["Query Postgres with user.id"]
  acctIn -->|empty| deny429["429"]
  acctIn -->|store down| deny503["503, bucket stays as it is"]
  kind -->|"GET export or POST import"| recentAcct["Recent session, then ACCOUNT bucket"]
  recentAcct --> handler
  kind -->|"DELETE /api/account/data"| clear["Recent session, then delete"]
```

### Inbound (this app)

`readAccountSession` runs in the proxy before the handler for every `/api` path except define, languages, and auth. A 401 or 403 from that check does not reach the handler. Routes that then call `requireAccountAuth` (`/api/bootstrap`, `/api/texts*`, `/api/lookups*`, `/api/contexts`, `/api/preferences`, `/api/account/bring`, `/api/account/export`, `/api/account/import`, `/api/realtime`) are capped per signed-in user at a burst of 100 and 120 per minute (`ACCOUNT_INBOUND_*`, Redis key `rl:account:${userId}` in `src/lib/server/inboundLimit.ts`). `DELETE /api/account/data` calls `readAccountSession` and the recent-session check, and it does not take an account token. `GET /api/account/export` and `POST /api/account/import` are in that capped set, and they also require a recent session. A session older than `SESSION_RECENT_AGE_SECONDS` is HTTP 403 before any token is taken. A recent session takes one token, then the handler runs. `GET /api/realtime` takes one token when the connection opens, including each reconnect, and does not take a token for each event. Because that bucket is stored in Redis (`src/lib/server/sharedBucket.ts`), the cap holds across all isolates. When Redis is missing or does not answer, the request is refused with HTTP 503 and the account bucket stays as it is. When the account bucket is empty, the response is HTTP 429. `/api/define` and `/api/languages` are capped per client address at a burst of 30 and 60 per minute (`DEFINE_INBOUND_*`). The client key is the first `x-forwarded-for` hop, otherwise `x-real-ip`, otherwise `local`. That bucket lives in the process, alongside the global firewall rule. When the define bucket refuses, the response is HTTP 429 and the handler body does not run.

### Outbound (Wiktapi)

Before a Wiktapi fetch, `acquireWiktapiSlot` takes a token from a bucket stored in Redis (`src/lib/wiktapi/rateLimit.ts`). The bucket starts with 8 tokens and refills at 30 per minute, up to 8. Every running copy draws from that same bucket. The wait queue on one process is 8 deep. A ninth caller on that process is refused at once. A caller that was admitted waits at most 5 seconds from the moment it asked, including time it already spent in the queue, and then gets 429. That wait is not a retry. When Redis does not answer, the lookup proceeds without taking a token and without waiting. A hit in the language-list cache takes no token. One refresh in flight takes one token, and other callers wait for that refresh. A lookup for Any takes a second token when the word response has entries and those entries do not already name a language. That second request is `GET /v1/en/word/{word}/definitions`. A miss, and a lookup for a chosen language, still take one token.

### Auth

Better Auth’s own limiter on `/api/auth/*` is held in memory, per isolate. Sign-in is OAuth only, so the limiter is not protecting a password check.

### Vercel Firewall

The Hobby plan allows one rate-limit rule in the firewall (`lookups`: Request Path equals `/api/define` or `/api/languages`, fixed window of 120 requests per 60 seconds per IP address → 429). Together with the per-isolate `DEFINE_INBOUND_*` burst bucket and the shared Redis outbound Wiktapi bucket, this bounds public lookup traffic across the deployment while authenticated routes rely on the shared per-user Redis `ACCOUNT_INBOUND_*` bucket.

## Polish

The scrolling area in each panel fades across a short band at the top and at the bottom. A band is present only when more content lies past that edge. When the content fits, or that edge of the content is already in view, that band is absent. While the definitions column shows its sticky History or Back bar, the top band starts at the bottom of that bar. The bar stays solid, and the text just under it fades. The bar’s height is measured when the bar appears and whenever that height changes, and the measurement is written on the scrolling area as `--fade-band--head-position`. The toolbars and the Wiktionary attribution are outside the scrolling area, so they do not fade. [The scroll fade](scroll-fade.md) describes how the bands are drawn, and why a band stays off when there is nothing left to scroll.
