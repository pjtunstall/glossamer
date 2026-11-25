# Glossamer

Glossamer is a single-page reading app. The user pastes a passage, picks the language of that passage, and clicks a word to see its English Wiktionary definition beside the text. Definitions come from Alex Lichter’s hosted [Wiktapi](https://api.wiktapi.dev) (`GET /v1/en/word/…`), which serves Wiktionary data processed by Kaikki. The browser never calls Wiktapi itself. It calls this app’s route handlers, which fetch, trim, and cache the response.

The app works without an account. Guests keep texts, lookup history, context sentences, and a definition cache in IndexedDB. Signing in with GitHub or Google turns on account storage: those rows (not the definition cache) are copied to Neon Postgres and restored on another device. There is no separate “sync on/off” switch. A session means the account is the store.

This document describes the code as it runs, including limits, failure modes, and places where data can be lost, resurrected, or left inconsistent. It is meant to be enough for a reviewer to see what the system can do.

## Stack and entry points

- Next.js App Router (`next` 16), one UI route: `src/app/page.tsx` renders `AppShell`.
- Postgres on Neon via Drizzle (`src/lib/server/postgres.ts`). The pooled `DATABASE_URL` is used for app traffic. `sslmode` is pinned to `verify-full`.
- Auth is [Better Auth](https://www.better-auth.com) with the Drizzle adapter, OAuth only (`src/lib/auth.ts`). GitHub and Google are registered only when both the client id and secret are set. There is no email/password provider in the auth config. `user.deleteUser` is enabled. Sessions are Better Auth cookies (`nextCookies()`).
- Browser storage is Dexie/IndexedDB (`src/lib/db/schema.ts`) plus one `localStorage` key for preferences.

There is no `middleware.ts`. Route handlers enforce auth themselves, or they do not.

| Route | Auth | What it does |
| --- | --- | --- |
| `GET /api/define?word&lang` | None | Proxies one word lookup to Wiktapi and returns a trimmed JSON body. |
| `GET /api/languages` | None | Proxies the Wiktapi language list. |
| `GET /api/health/db` | None | Runs `select 1`. On failure returns the driver error message. |
| `GET/POST /api/auth/[...all]` | Better Auth | OAuth start, callback, session, sign-out, delete-user. |
| `GET /api/sync` | Session | Returns this user’s preferences, texts, lookups, and contexts. |
| `POST /api/sync` | Session | Upserts preferences; inserts texts, lookups, and contexts. |
| `DELETE /api/sync?kind&id` | Session | Deletes one text or one lookup for this user. |
| `DELETE /api/account/data` | Session | Deletes this user’s app rows. Does not delete the auth user. |

Mutating app routes call `getSessionUserId()` (`src/lib/server/session.ts`), which reads the Better Auth session from the incoming request headers. Every Postgres query on app tables includes `user_id = session user`. The app does not add its own CSRF token. State-changing fetches are same-origin `fetch` calls that send the session cookie (`credentials` default is `same-origin`). `POST` bodies use `Content-Type: application/json`.

## What the user can do

Landscape layout puts definitions on the left and the reader on the right. Portrait puts the reader on top and hides definitions until the header toggle or a word click opens them.

**Add a text.** The user searches the Wiktapi language list (plus a synthetic “Any | ?”), pastes a passage, and optionally types a title. Submit writes the text locally, then, if signed in, syncs. The reader shows one page at a time.

**Read and look up.** Each word-like token is a button. A click resolves the word against Wiktionary, shows the entry, and appends a history row for that language. The history list is the default definitions view. Clicking a history row redisplays it and does not add a row. A trash control deletes that history row. Highlighting (menu) marks every case-insensitive match of the last clicked surface on the current page. A header search looks up a typed word in the open text’s language, with an empty context sentence.

**Account.** Log in is GitHub and/or Google, whichever credentials exist. The login dialog says that logging in starts saving texts, lookup history, and context sentences to the account. If this browser still has guest rows, a second dialog offers: bring them into the account, discard them, or cancel (sign out and leave the guest rows alone). Log out uploads pending rows, deletes the local account database, and signs out. Remote rows stay. Menu → Clear data wipes the guest database when logged out, or account app data (server and this browser) when logged in, and leaves the login in place. Menu → Close account deletes the Better Auth user. Foreign keys cascade, so preferences, texts, lookups, and contexts go with it.

**Export / import.** Export downloads the active database (guest or account) plus preferences as JSON. Import replaces texts, lookups, and contexts in the active database. If signed in, it then syncs. There is no second confirmation beyond the file picker.

Info and legal copy live in the reader panel (`AppShell`). Dictionary text is rendered as React text nodes. The app does not use `dangerouslySetInnerHTML`. External links use `target="_blank"` and `rel="noreferrer"`.

## Configuration

All tunable limits live in `src/lib/config.ts`. Postgres `CHECK` constraints and the texts-quota trigger in `drizzle/0003_size_limits.sql` repeat the same numbers. Lengths are Unicode code points (`char_length` / `charLength`), not UTF-16 units.

| Name | Value | Meaning |
| --- | --- | --- |
| `EDITION` | `en` | Only the English Wiktionary edition is requested. |
| `PAGE_SIZE` | 5000 | Target characters per reader page. |
| `CONTEXT_MAX` | 300 | Max saved context sentence. |
| `MAX_TEXT_CHARS` | 20,000 | Max one source text. |
| `MAX_TEXTS_MB` | 20 | Max total saved texts per user. |
| `MAX_TITLE_CHARS` | 48 | Title length. |
| `MAX_LANGUAGE_CHARS` | 32 | Language code. |
| `MAX_LANGUAGE_LABEL_CHARS` | 120 | Language label. |
| `MAX_SURFACE_CHARS` | 500 | Clicked or typed word stored in history. |
| `MAX_LEMMA_CHARS` | 500 | Settled lemma. |
| `MAX_LOOKUP_SENTENCE_CHARS` | 600 | Sentence stored on a history row. |
| `MAX_ID_CHARS` | 64 | Client-generated row id (UUIDs are 36). |
| `DEFINITIONS_MAX_MB` | 100 | LRU cap on the local definition cache. |
| `FORM_OF_MAX_DEPTH` | 3 | Auto-followed form-of / alt-of steps. |
| `SYNC_BATCH` | 500 | Max rows of each kind per sync request. |
| `WIKTAPI_RATE_PER_MINUTE` | 30 | Refill rate of the outbound token bucket. |
| `WIKTAPI_RATE_BURST` | 8 | Bucket capacity. |
| `WIKTAPI_RATE_WAIT_MS` | 5,000 | Max wait for a token before HTTP 429. |
| `DEFINITION_SCHEMA_VERSION` | 1 | Stale cached entries are dropped and refetched. |
| `LOOKUP_STRIP_DIACRITICS_LANGS` | `ang`, `la` | Also try the headword with combining marks removed. |
| `LOOKUP_ETH_TO_THORN_LANG` | `ang` | Also try lowercase eth rewritten to thorn. History still stores the clicked spelling. |

The per-user text quota is an estimate: `(char_length(title) + language + language_label + content) * 2`, compared with 20 MiB. It is not the byte size of the UTF-8 string.

## Data model

### Browser

`localStorage["glossamer.preferences"]` holds `{ language, languageLabel, highlighting }`. It is one key for the whole origin. It is not partitioned by user id. Defaults are language `?` (“Any”) and highlighting on. Reads during SSR return the defaults so the server-rendered page does not depend on `localStorage`.

IndexedDB database name:

- logged out: `glossamer-guest`
- logged in: `glossamer-user-{betterAuthUserId}`

`setDbUser` switches which database `getDb()` returns. Stores:

| Store | Contents | Evicted automatically? |
| --- | --- | --- |
| `texts` | `id`, `title`, `language`, `languageLabel`, `content`, `created_at`, `synced_at` | No. Insert rejected over the per-text and total caps. |
| `lookups` | `id`, `language`, `edition`, `surface`, `sentence`, `lemma`, `status` (`found` \| `not_found`), `looked_up_at`, `synced_at` | No. No row-count cap. |
| `contexts` | `id`, `language`, `lemma`, `sentence`, `created_at`, `synced_at`. Unique on language + lemma + sentence. | No. No row-count cap. |
| `definitions` | Key `[edition, language, headword]`, trimmed JSON, timestamps, `schema_version` | Yes. LRU above 100 MB. Never synced. |

`synced_at` is `""` until the server accepts the row. Ids are `crypto.randomUUID()` for rows the app creates. Import and sync trust ids that pass the length check; they are not required to be UUIDs.

After the first successful recorded lookup, the app calls `navigator.storage.persist()` once per page load (`src/lib/storagePersist.ts`). The browser may still refuse. Guest data can disappear if the browser evicts storage.

### Server

App tables (`src/lib/server/schema/app.ts`), all keyed by the Better Auth user id:

- `preferences` — one row per user. Language, label, highlighting, `updated_at`.
- `texts` — primary key `(user_id, id)`. `CHECK` lengths. `BEFORE INSERT` trigger `texts_enforce_user_quota` rejects a new id that would pass 20 MiB. Re-insert of an existing id skips the quota check.
- `lookups` — primary key `(user_id, id)`. `CHECK` lengths. No quota trigger.
- `contexts` — primary key `(user_id, id)` plus unique `(user_id, language, lemma, sentence)`. `CHECK` lengths. No quota trigger.

`ON DELETE CASCADE` from `user.id` removes these rows when the auth user is deleted.

Better Auth’s own tables (`user`, `session`, `account`, `verification`) are in `src/lib/server/schema/auth.ts`. `session` stores `ip_address` and `user_agent`. `account` stores OAuth `access_token`, `refresh_token`, `id_token`, expiry, and scope. The app code never reads those tokens; Better Auth writes them.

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

Wiktionary glosses, examples, IPA, and inflection forms are shown in the panel and cached in IndexedDB. They are not written to Postgres.

## Lookup behavior

Candidate headwords (`normaliseHeadwords`): the NFC surface, then that string lowercased. For Latin (`la`) and Old English (`ang`), also the same forms with diacritics stripped. For Old English, also lowercase forms with `ð` rewritten to `þ`. The first candidate that returns at least one entry wins. With language Any (`?`), the define route omits Wiktapi’s `lang` filter and keeps entries for every language. Diacritics are not stripped in that mode, so a Latin or Old English word that Wiktionary indexes without marks can miss when Any is selected.

A hit is followed automatically when every `form_of` and `alt_of` across its entries names a single next word, up to three steps. Several targets become links; the history row’s lemma stays null until the user opens one. Opening a link fetches that word and appends it. It does not auto-follow further; the next targets stay as links, and the lemma recorded for the click is the opened word. If the chain is still a single form-of when depth runs out, that further target is not added to `pendingLemmas`, so it is drawn as text rather than a button.

Network errors and HTTP 429 are not written to history. The panel shows the error and a Try again button, which calls `runLookup` again. A genuine miss is stored as `status: "not_found"` and shown dimmed in history.

`fetchDefine` keeps an in-memory map for the page lifetime, including empty 404 bodies. `clearDefineCache` is never called. A second click on the same miss in the same page load does not hit the network; it replays the cached empty result and can append another history row. 404 responses from `/api/define` are also sent with `Cache-Control: public, s-maxage=86400, stale-while-revalidate=604800`, so a miss can stay cached at the CDN for a day (stale for a week) even after Wiktionary adds the word. Successful definitions use the same cache header. 429 and unexpected errors use `Cache-Control: no-store`.

Found definitions are written to IndexedDB under the Wiktapi page title (`entry.word`), which may differ from the string that was requested. The in-memory map is keyed by the requested language and word.

Context sentence (`contextSentenceForOffset`): the `Intl.Segmenter` sentence containing the click, if it is at most 300 characters; otherwise a 300-character window around the word, cut on spaces. That string is stored on the history row (clamped to 600). When a lemma is settled, the same string is also stored in `contexts` under `(language, lemma, sentence)` if that triple is new. Misses do not get a context row. Header search stores an empty sentence, and an empty sentence is not inserted into `contexts`.

Clicking a history row (`reopenHistoryLookup`) does not insert a row. For `not_found` it returns immediately. Otherwise it loads the surface entry, then any lemma that appears as `lemma` on some history row in that language. The row’s own lemma, if set, loads saved context sentences for display.

Removing a text deletes that text only. Lookups and contexts for its language remain. Deleting a history row deletes that row only, locally and (best effort) on the server. It does not delete context rows.

## Sync rules

Saving is local-first. The UI writes IndexedDB, then calls `runAccountSync` if there is a session.

1. `GET /api/sync` downloads every row for the user. There is no paging.
2. If the server has preferences, they replace `localStorage`.
3. Rows whose `id` is absent locally are inserted and marked synced. Existing local ids are left unchanged, even when the body differs.
4. Local titles are disambiguated (`Untitled {language}`, then `" 2"`, `" 3"`, …). Renaming a row clears `synced_at`.
5. Unsynced rows are `POST`ed in batches of 500, at most 20 rounds per sync (10,000 rows of each kind per call). Accepted ids are stamped with the server’s `syncedAt`.

Server insert semantics:

- Preferences: `INSERT … ON CONFLICT (user_id) DO UPDATE`. Last successful push wins. No version column.
- Texts, lookups, contexts: `INSERT … ON CONFLICT DO NOTHING`. A second push of the same `(user_id, id)` does not change title, body, lemma, or sentence. If the row exists, the id is still returned in `accepted`, and the client marks it synced. Local and server copies can then disagree forever, because pull also refuses to overwrite an existing id.
- The text quota and `CHECK` constraints reject individual items. The response lists them in `rejected` and still returns 200. The client surfaces the first rejection as a limit error. Other sync failures are quiet unless the caller asked for a visible result.
- Field strings are clamped (title, language, sentences, lemma, surface). Text **content** is rejected when longer than 20,000 characters, not truncated. Invalid ids, empty titles, and bad dates are rejected. Client-supplied ids are accepted up to 64 characters.

`pushPreferencesOnly` posts preferences and nothing else. It does not go through the sync queue, so it can race a pull that is already in flight.

`DELETE /api/sync` is best effort and is not retried. `deleteRemoteText` / `deleteRemoteLookup` ignore network failure. The next pull inserts any remote row whose id is missing locally, so a failed delete comes back. A pull that was already running when the delete finished can do the same. There is no delete API for contexts or for preferences alone.

Two devices converge by union of ids, not by merging fields. Deletes and title edits do not propagate reliably. Preference writes are last-push-wins.

## Auth lifecycle

```text
logged out  --OAuth-->  session
                         |
                         +-- guest DB has rows --> prompt
                         |     bring: copy into user DB (skip existing ids), clear guest texts/lookups/contexts, sync
                         |     discard: wipe guest DB (including its definition cache), sync
                         |     cancel: wipe the user DB, sign out, leave guest DB in place
                         |
                         +-- no guest rows --> sync
                         |
logged in --log out--> push prefs, sync, wipe user DB, signOut
logged in --clear data--> DELETE /api/account/data, wipe user DB, stay signed in
logged in --close account--> wipe user DB, Better Auth deleteUser (cascade deletes server rows)
```

Cancel on the guest prompt deletes the local account database before sign-out. That includes unsynced rows left from an earlier session on this browser. Remote data is not pushed in that branch. The next login downloads the server copy again; anything that existed only in that local database is gone.

Log out still clears the local account database if the pre-logout sync throws. Unsynced rows that failed to upload are dropped from this browser. They remain on the server only if an earlier push had accepted them.

Bring-guest copies texts, lookups, and contexts. It does not copy definitions or `localStorage`. Guest rows whose id already exists in the user database are skipped. A text over the character cap or a merge that would pass 20 MiB aborts the merge before any copy; the guest database is left intact in that failure path. On success the guest texts, lookups, and contexts are cleared. Guest definitions stay in `glossamer-guest`.

Close account clears IndexedDB first, then calls `deleteUser()`. If delete fails, the local copy is already gone and the server account is still there. The next login pulls it back. `localStorage` preferences are not cleared by log out, clear data, or close account. The next sync can write them back to a new or surviving account.

Clear data while signed in deletes server app rows and the local account database. It does not delete the Better Auth user, sessions, or OAuth account row. Because preferences live in `localStorage`, the next sync pushes them and recreates the `preferences` row.

## Import

`importGuestData` checks `version === 1`, then in one transaction clears texts, lookups, and contexts and inserts the file. Definitions are untouched. Oversized text content or a total over 20 MiB fails the whole import before the transaction. Invalid lookup and context rows are skipped silently. Valid texts keep their ids and are stored with `synced_at: ""`. Preferences in the file overwrite `localStorage` (language, label, highlighting), clamped to the max lengths.

While signed in, import then syncs. Pull runs first, so server rows whose ids were not in the file are copied back into the database the import just replaced. Imported ids that already exist on the server are not updated (`ON CONFLICT DO NOTHING`) and are then marked synced. An import is not a full account replace.

## Wiktapi proxy

`fetchTrimmedWord` waits for a process-local token bucket, then `GET {WIKTAPI_BASE_URL}/v1/en/word/{encodeURIComponent(word)}` with optional `?lang=`. The base URL comes from the environment and must be an absolute URL without a trailing slash. The word is a single encoded path segment, so it cannot add extra path segments. `lang` is passed through as a query parameter. The define route does not cap `word` or `lang` length and does not check `lang` against the language list. Any is the only special case: blank or `?` omits `lang`.

The bucket starts with 8 tokens and refills at 30 per minute, up to 8. Callers on one Node process share it and wait up to 5 seconds. On serverless, each isolate has its own bucket, and `/api/define` is unauthenticated, so the cap is not a global or per-user limit. A caller can use the deployment as an open proxy for English Wiktionary word lookups, bounded mainly by how many isolates are warm and by Wiktapi itself.

`trimWordResponse` keeps part of speech, language, senses (raw glosses if present, otherwise glosses; tags; `form_of`; `alt_of`; links; examples), IPA and rhymes, and forms. It drops forms tagged `table-tags`, `inflection-template`, or `class`. It drops anything else in the upstream JSON (categories, translations, and similar). If `lang` was requested, entries whose `lang_code` differs are dropped. A 404 from Wiktapi becomes `{ entries: [] }` and HTTP 404 from this app. A malformed body becomes HTTP 502. Upstream 429 is passed through. Other upstream 5xx become 502; other 4xx are forwarded.

`/api/languages` applies the same bucket, keeps codes that match a conservative Latin-tag pattern, have at least one entry, and are not `unknown` / `mul` / `mult` / `inter` / `conv`, and labels them with a small override table, then `Intl.DisplayNames`, then the Wiktapi name if it looks like Latin text, otherwise the code.

`/api/health/db` is unauthenticated. Failure responses include `error.message` from the Postgres driver, which can contain host or connection details.

## Rendering and page model

`paginateText` splits on `Intl.Segmenter` sentences, packing them into pages of about 5,000 characters. A sentence longer than 5,000 characters is hard-split on whitespace. `segmentWords` tokenises the current page with the text language (`und` when the language is Any). If `Segmenter` is missing, it falls back to a Unicode-letter regex. `lang` and `dir` are set on the page (`rtl` for a fixed set of language codes: Arabic, Hebrew, Persian, Urdu, Yiddish, Pashto, Sindhi, Uyghur, Dhivehi, Central Kurdish, Syriac). `data-script` selects a self-hosted font stack (Literata for Latin/Cyrillic/Greek, Noto for Arabic, Hebrew, Devanagari, Thai; CJK uses fonts already on the device).

The reader attaches one click handler. It reads `data-word` and `data-start` from the button. Highlighting compares `toLocaleLowerCase()` of the last clicked surface to each token.

## Call graphs

### Page load

```mermaid
flowchart TD
  page["page.tsx Home"] --> shell["AppShell"]
  shell --> session["useSession"]
  session --> authGet["GET /api/auth/get-session"]
  shell --> langs["useLanguages"]
  langs --> langRoute["GET /api/languages"]
  langRoute --> fetchLang["fetchLanguageOptions"]
  fetchLang --> slot["acquireWiktapiSlot"]
  fetchLang --> wiktLang["GET Wiktapi /v1/languages"]
  shell --> setUser["setDbUser(session user id or null)"]
  setUser --> listTexts["listTexts"]
  listTexts --> idb[("IndexedDB getDb")]
  shell --> prefs["readPreferences"]
  prefs --> ls[("localStorage")]
  shell -->|"signed in, no guest prompt"| sync["performSync → runAccountSync"]
  shell -->|"just signed in, guest rows exist"| prompt["LoginSyncDialog"]
```

### Paste a text

```mermaid
flowchart TD
  form["handleSubmit"] --> cap{"content ≤ 20_000?"}
  cap -->|no| err["form error"]
  cap -->|yes| save["saveText"]
  save --> quota{"local total ≤ 20 MiB?"}
  quota -->|no| err
  quota -->|yes| put["texts.put"]
  put --> idb[("IndexedDB")]
  form --> pref["updatePreferences"]
  pref --> ls[("localStorage")]
  form -->|"signed in"| pushPref["pushPreferencesOnly"]
  pushPref --> post["POST /api/sync preferences only"]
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
  define --> mem{"in-memory map?"}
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
  run -->|"found or not_found"| rec["recordLookup"]
  rec --> addL["addLookup"]
  rec --> addC["addContextIfNew if lemma settled"]
  rec --> persist["requestPersistentStorage"]
  rec -->|"signed in"| sync["performSync"]
  run -->|error| showErr["show error, write nothing"]
  links --> open["handleOpenLemma → openLemmaLink → recordLookup"]
```

`handleRetry`, `handleTryAlternative`, and `handleWordSearch` all enter at `runLookup` and then `recordLookup`, except that an error return skips `recordLookup`. `handleSelectHistory` calls `reopenHistoryLookup` and does not call `recordLookup`.

### Account sync

```mermaid
flowchart TD
  run["runAccountSync"] --> pull["GET /api/sync"]
  pull --> auth["getSessionUserId"]
  auth -->|missing| u401["401"]
  auth --> db[("Postgres: preferences, texts, lookups, contexts")]
  pull --> overwrite["remote prefs replace localStorage"]
  pull --> missing["putMissingRows: insert ids absent locally"]
  missing --> titles["disambiguateTextTitles"]
  titles --> push["POST /api/sync unsynced batch"]
  push --> prefsW["upsert preferences"]
  push --> insT["insert texts, quota trigger, on conflict do nothing"]
  push --> insL["insert lookups, on conflict do nothing"]
  push --> insC["insert contexts, on conflict do nothing"]
  push --> mark["mark accepted ids synced_at"]
  mark --> more{"accepted any and unsynced remain and round < 20?"}
  more -->|yes| push
```

### Delete, export, import

```mermaid
flowchart TD
  rmText["confirmRemoveActiveText"] --> delLocal["deleteText"]
  delLocal --> delRemote["DELETE /api/sync?kind=text&id"]
  rmHist["handleDeleteHistory"] --> delL["deleteLookup"]
  delL --> delRL["DELETE /api/sync?kind=lookup&id"]
  exp["handleExport"] --> dump["exportGuestData: active DB + localStorage prefs"]
  imp["handleImportFile"] --> replace["importGuestData: clear and replace texts, lookups, contexts"]
  replace -->|"signed in"| sync["pushPreferencesOnly + runAccountSync"]
  clearOut["Clear data, logged out"] --> guestWipe["clearGuestDatabase"]
  clearIn["Clear data, logged in"] --> apiDel["DELETE /api/account/data"]
  apiDel --> userWipe["clearActiveDatabase"]
  close["Close account"] --> userWipe2["clearActiveDatabase"]
  userWipe2 --> delUser["deleteUser → Better Auth, cascade"]
```

## Reviewer notes

These are behaviors of the current code that are easy to miss from the product description alone.

**Personal text is stored in full where sync is on.** A signed-in user’s passages, clicked words, and surrounding sentences are in IndexedDB and in Postgres. Export writes that same material to a JSON file the user downloads. Import of a signed-in session uploads it.

**The definition proxy is public.** Anyone who can reach the deployment can look up words through it. Caching is `public`. The rate limit is per server process, not per IP or per user, and is weak across serverless isolates.

**`/api/health/db` is public and can echo a database error string.**

**There is no cap on how many lookup or context rows a user can store.** Each context sentence is truncated to `CONTEXT_MAX` (300 characters), and each history sentence to 600, in the browser, on import, and again on the server (`CHECK` constraints). That matches the plan. What the plan does not limit, and the code also does not, is the number of those rows. Texts are capped per item and at about 20 MiB per user. History and context rows are not. Each signed-in client syncs them in batches, and `GET /api/sync` returns the entire set in one response. A large history is both a storage cost and a large download on every sync.

**Ids are client-chosen.** The server accepts any id up to 64 characters for the session’s own user. It does not accept another user’s rows, because `user_id` is taken from the session, not the body.

**Insert-only sync plus best-effort delete.** Updates to an existing text or lookup do not reach the server. A failed or in-flight delete can put the row back on the next pull. Context rows have no delete path. Title disambiguation can rename a synced row locally, clear `synced_at`, and then have the push “succeed” without changing the server title (`src/lib/db/titles.ts` comments on this).

**Preferences are global on the origin.** The account’s language and highlighting overwrite the same `localStorage` key a guest uses. They survive log out and account deletion, and the next sync can recreate the server preference row after Clear data.

**Cancel sign-in and failed log out can drop local account data.** Cancel wipes the user database without pushing. Log out wipes it even when the flush fails.

**Import is not a confirmation-gated replace of the account.** It replaces the local stores immediately. The following pull reinserts server rows that were not in the file. Same ids do not update server content.

**Not-found is sticky for the page, and often for the CDN.** The in-memory map caches empty definitions. The define route caches 404s publicly for a day. Try again helps network and rate-limit errors, which are not cached that way. Clicking the same missing word again records another history row from the cached miss.

**Guest and account definition caches are separate.** Merge does not copy them. They are rebuilt on demand and can be evicted LRU. Texts, lookups, and contexts are not evicted to make room.

**OAuth provider tokens sit in Postgres** in Better Auth’s `account` table, along with session IP and user agent. Closing the account cascades from `user` and removes them. Clear data does not.

**Dictionary content is untrusted text, rendered as text.** Trimmed glosses and the user’s own passage go through React children, not HTML injection. A hostile Wiktapi response can still put arbitrary strings on screen and into IndexedDB, bounded by whatever Wiktapi returns and by the 100 MB definition cap.

**There is no in-app path that sends the passage to Wiktapi.** Only individual headwords are requested, and only from the server. A compromised or replaced `WIKTAPI_BASE_URL` would send those headwords, and the language-list fetch, to that host instead.
