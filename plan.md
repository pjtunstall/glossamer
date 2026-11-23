# Glossamer

A web app to help language learners read texts in another language. The user pastes in a source text, chooses the language of the text, then clicks any word to see its definition from the English Wiktionary. The source text and the definition are visible side by side.

The app works with or without an account. Everything is stored in the browser. A logged-in user can opt in to sync: preferences, lookup history, context sentences, and short source texts (up to `SYNC_TEXT_CHARS`) are then also saved in a remote database so they can be restored on another device. Longer texts stay in the browser only. Sync is off until the user chooses it (on login/register or later in settings).

## Stack

- Next.js (App Router, TypeScript) on Vercel
- Postgres on Neon, accessed through Drizzle
- Dexie (a wrapper for IndexedDB) in the browser
- Auth: OAuth-only sign-in with GitHub and Google, using Better Auth with its Drizzle adapter
- Vitest for unit tests, Playwright for a few end-to-end tests, GitHub Actions for CI

## Configuration

All tunable values live in one config file.

| Name | Value | Meaning |
| --- | --- | --- |
| `EDITION` | `en` | Wiktionary edition used for definitions |
| `PAGE_SIZE` | 5000 | Characters per page of source text |
| `CONTEXT_MAX` | 300 | Maximum length of a saved context sentence, in characters |
| `MAX_TEXT_CHARS` | 500,000 | Maximum length of one source text (browser) |
| `MAX_TEXTS_MB` | 20 | Maximum total size of saved texts per user (browser) |
| `SYNC_TEXT_CHARS` | 20,000 | Maximum length of one source text that may be synced to the server (~4 reader pages; longer texts stay local-only) |
| `DEFINITIONS_MAX_MB` | 100 | Cached definitions are evicted (least recently used first) above this |
| `FORM_OF_MAX_DEPTH` | 3 | Maximum number of steps followed automatically from an inflected form towards its lemma |
| `SYNC_BATCH` | 500 | Maximum rows per request when saving history to the server |

## Layout

The layout depends on the window shape. Both layouts have a button to log in, register or log out.

- **Landscape:** definition panel on the left, reader panel on the right.
- **Portrait:** definition panel on top, reader panel below.

**Reader panel:** the current page of the source text, with previous/next page controls, and a way to switch between saved texts, paste a new one, or remove a saved text. Removing a text deletes only that text from the browser (and from the server if it was synced); lookup history and context sentences for its language are left alone. Each text has a language. When pasting, the storage hint reflects whether the user is logged in and whether sync is on: guests are told the text stays in the browser; with sync on, short texts may also be saved to the account.

**Definition panel:**

- Default view: the lookup history for the language of the open text, newest first, as a clickable list. Each row shows the word as clicked and its lemma (e.g. "keine → keiner"). Unsuccessful lookups are shown dimmed.
- Entry view: the entries opened for the most recent click, in the order they were opened, each with an expandable list of its inflected forms, shown only when the entry has any. Each form is listed with its tags as Wiktapi gives them, leaving out rows that describe the table rather than a form (tagged `table-tags`, `inflection-template` or `class`). Where an entry is a form of one or more other words, the words it points to appear as links (see Lookups).

Every definition shows a credit line (see Attribution).

## Wiktapi

Definitions come from Alex Lichter's hosted Wiktapi (`https://api.wiktapi.dev`), which serves Wiktionary data processed by Kaikki.

- The MVP uses only the `en` edition, which is by far the most complete. The source text can be in any of the 100+ languages from `GET /v1/languages`, which the user picks by name; the app sends the code.
- The browser never calls Wiktapi directly. It calls our own route handler, which requests `GET /v1/{edition}/word/{word}?lang={code}`, keeps only the entries for the requested language and the fields the app uses (dropping, for example, `categories`), and sets cache headers so that Vercel caches the response. The base URL is an environment variable, and requests carry a User-Agent identifying Glossamer.

## Lookups

When the user clicks a word in the text:

1. Find the clicked word using the page's word spans and normalise it: try the exact form first, then lowercase.
2. Look for the definition in IndexedDB under (edition, language, headword). If it isn't there, request it from the route handler.
3. If the word is found, save the definition (once per key) and display it. If a sense is tagged `form-of` or `alt-of` (an alternative spelling), the words in its `form_of` or `alt_of` list are the lemmas it points to. Collect them across all of the word's entries, without duplicates (Spanish _dichas_ has three entries but points only to _dicho_ and _dicha_). The two kinds can be chained: Old English _biworpen_ is a form of _biweorpan_, which is an alternative form of _beweorpan_. There are two cases. If there is exactly one lemma, fetch and display that entry too, repeating for up to `FORM_OF_MAX_DEPTH` steps. If it points to several, show each as a link in the entry and let the user open the ones they want. Opening a link fetches and displays that entry after the ones already shown, so entries accumulate in the order they are opened. When entries are followed automatically, the lemma recorded for the click is the last entry reached.
4. If the word isn't found, tell the user, and record the lookup as not found.
5. Network errors and rate-limit responses are not recorded. Show an error and let the user try again.

**Lookup history.** Add one row per click, recording the clicked word (`surface`), its context sentence and, once known, its lemma. Following a link to a lemma adds a further row with the same word and sentence and the chosen lemma. A row's lemma is therefore empty if the word wasn't found, or if it points to several lemmas and none has been chosen yet. Repeats are allowed in the history, but not in the saved definitions. Unsuccessful lookups stay in the history so the user can retry later or look elsewhere; clicking one retries it.

Clicking a history row adds no new row. It shows the entry for the row's word, followed by the entries for any lemmas it points to that the history shows have been opened (a lemma counts as opened if any row in that language has it as its lemma), with the rest as links. Nothing about links is stored: it is worked out from the cached entry and the history, so it also works after history is restored from the server and the entry is fetched again. If the row has a lemma, every saved context sentence for that lemma is shown too.

**Context sentences.** The context sentence for a click is the sentence containing it (found with `Intl.Segmenter` at sentence level) or, if the sentence is longer than `CONTEXT_MAX` or can't be identified, `CONTEXT_MAX` characters around the word, cut at word boundaries. It is saved on the history row. Whenever a lemma is settled (the word is itself a lemma, or has a single lemma, or the user opens a link), the sentence is also saved under that lemma in `contexts`. Context sentences belong to a lemma, so clicking another word with the same lemma in a different sentence adds a new sentence, and the same sentence is never saved twice for a lemma. Words that aren't found get no entry in `contexts`.

**Highlighting.** Highlight every instance of the most recently clicked word on the current page, ignoring case. The user can turn highlighting off.

## Reader

- The text is split into pages of about `PAGE_SIZE` characters, ending at the last sentence boundary before the limit.
- Words are found with `Intl.Segmenter` using the text's language. Each word of the current page is rendered in its own span, with a single click handler on the page.
- The text and definition elements carry the right `lang` and `dir` attributes, which also selects the right font for languages sharing a script. Fonts are a Noto-based stack, self-hosted per script, starting with a few languages.

## Storage

### In the browser

**localStorage** holds preferences: the last-used text language, whether highlighting is on, and whether account sync is enabled. Read them after the page loads, to avoid mismatches with the server-rendered page.

**IndexedDB** (via Dexie) holds everything else. There is one database for guests and one per registered user.

```txt
texts        id (uuid), title, language, content, created_at, synced_at
lookups      id (uuid), language, edition, surface, sentence,
             lemma (null if not found, or if no lemma has been chosen yet),
             status ('found' | 'not_found'), looked_up_at, synced_at
             indexes: [language, lemma], looked_up_at
contexts     id (uuid), language, lemma, sentence, created_at, synced_at
             indexes: [language, lemma]; no duplicate [language, lemma, sentence]
definitions  key [edition, language, headword], entry (json), fetched_at,
             last_accessed_at, schema_version
```

- IDs are generated in the browser, so rows can go to Postgres unchanged.
- Lookups refer to definitions by key (edition, language, and the surface word or lemma) rather than a stored pointer. IndexedDB has no foreign keys, so relationships are kept consistent in code. The first version has no way to delete history.
- `headword` is the word the entry is for, which may be an inflected form or a lemma.
- `edition` is always `en` for now. It stays in the stored rows and definition keys so that other editions can be added later without changing the data.
- `definitions` are the only data that can be rebuilt, so they are evicted least recently used first when the total exceeds `DEFINITIONS_MAX_MB`. A definition whose `schema_version` is out of date is dropped and fetched again. Texts, lookups and contexts are never evicted automatically.
- Texts are limited to `MAX_TEXT_CHARS` each and `MAX_TEXTS_MB` in total in the browser. Only texts whose content length is at most `SYNC_TEXT_CHARS` are eligible to sync; longer texts keep an empty `synced_at` and never leave the device.
- After the first lookup, ask the browser to keep the storage (`navigator.storage.persist()`). Guests can export and import their texts, lookups, contexts and preferences as a JSON file, with a note that browsers may clear storage (Safari does after about seven days without a visit).

### In the remote database (registered users)

Neon Postgres, through Drizzle, with tables for `preferences` (language, highlighting, sync enabled), `texts`, `lookups` and `contexts`. The last three have the same columns as in the browser plus `user_id`, with primary key (`user_id`, `id`). Definitions are never stored remotely. A synced text must be ≤ `SYNC_TEXT_CHARS`; the server rejects larger bodies.

Saving is local-first. Every change is written to IndexedDB first. When the user is logged in **and** has sync enabled, eligible rows are then sent to the server in batches of at most `SYNC_BATCH`. Rows with an empty `synced_at` are sent again on app start and when the connection returns (still only if sync is on). Texts over `SYNC_TEXT_CHARS` are never uploaded.

- **Register / log in:** ask whether to turn on sync for this account (default: leave sync off). The choice is stored in preferences and can be changed later. If they enable sync and the guest database has data, offer to merge it into the account (copied across, then cleared from the guest database), then exchange rows with the server. If sync stays off, the account’s remote data is left alone and the session uses only local storage (plus a per-user Dexie database as today).
- **When sync is on:** retrieve any rows from the server that are missing locally and send any local rows missing from the server. Rows are matched by `id`, and existing rows are left alone. If the server has preferences, they replace the local ones (except that turning sync off locally is always respected until the user turns it on again).
- **Log out:** return to the guest database. The account's local database stays in the browser.

The server accepts only requests from a logged-in user, scopes every query to that user, and limits the size of each field and request.

## Attribution

Wiktionary content is CC BY-SA. Whenever a definition is shown in the definitions panel, include a footer to the panel, containing the text "From Wiktionary, CC BY-SA 4.0", with a link to the entry's Wiktionary page and to the licence. The page is built from the language and word, so nothing extra is stored. An About page credits:

- Alex Lichter, for Wiktapi
- Kaikki, for processing the Wiktionary data
- Wiktionary

## Build order

1. **Skeleton.** `create-next-app` with TypeScript and the App Router, pushed to GitHub and connected to Vercel straight away. Add the config file.
2. **Definition route.** The route handler that fetches and trims a word from Wiktapi, with cache headers.
3. **Reader and definitions.** Paste text, paginate, click a word, show the definition (and lemma and forms list), with no storage yet.
4. **Guest mode.** Dexie stores, lookup history panel, context sentences, preferences, highlighting, text list (open, new, remove), language switching, export/import, size limits. This is the MVP.
5. **Accounts.** Neon and Drizzle schema, sign-in, opt-in sync (including short texts), and the register/login steps above.
6. **Before public launch.** A privacy notice (when sync is on, context sentences and short texts are stored on the server), an option to delete the account and all its server data, a rate limit on the define and sync routes using Vercel's firewall rules, and fonts for more scripts.

## After the MVP

- Highlight all forms of the latest lemma: build a set of single-word forms from the lemma's entry, tokenise each page on demand, and mark matches on the current page. Nothing is stored.
- Highlight the last few lemmas with decreasing emphasis (use styled spans if font weight is used as part of this emphasis, since the CSS Custom Highlight API can't set font weight).
- At click time, check an IndexedDB index of inflected forms to avoid a network request for forms of lemmas already saved.
- Deleting history, and keeping several devices continuously in sync.
- If pages of word spans prove too slow, find the clicked word from the click position instead.
- If Wiktapi proves slow or unreliable: a shared definitions table in Neon, or self-hosting Wiktapi.

## Open questions

- What are Wiktapi's rate limits and terms for the hosted instance? Ask the author or check the repository; this also decides whether self-hosting is needed.
- What do real Wiktapi responses look like in the other languages we want to support, especially the forms list of lemmas, whose tags look inconsistent for Old English? (`form_of` and `alt_of` name the lemmas; checked for Spanish _dichas_ and Old English _biworpen_.) Inspect them (and measure a typical entry's size, to confirm `DEFINITIONS_MAX_MB`) before finalising the lookup steps and the forms list.
