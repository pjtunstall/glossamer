# Terminology

- [Lookups](#lookups)
  - [Overview](#overview)
  - [How one target is followed](#how-one-target-is-followed)
  - [Concepts](#concepts)
- [Pages](#pages)
  - [Overview](#overview-1)
  - [Concepts](#concepts-1)

## Lookups

### Overview

The [glossary](glossary.md) records the words this app uses. This note records where those words part company with Wiktionary and with [Wiktapi](https://api.wiktapi.dev). It is intended as a first step towards choosing more consistent, clear, and unambigious names.

Three glossary entries cover a lookup, and each one points at the wrong object.

**Surface.** The glossary calls this the spelling that was clicked or typed. A surface form, in linguistics, is opposed to an underlying form. This app stores no underlying form. Calling the field a spelling does not pick it out either: the request, the response title, the canonical form, and a form-of target are spellings too. Wiktapi has no name for this field. Wiktapi sees only the path parameter, after this app has rewritten the click or the typed word.

**Headword.** The glossary calls this the dictionary form sent to Wiktionary. A headword, on Wiktionary and in a dictionary, is the citation form printed on the headword line. Wiktapi calls the path parameter `word`. This app may send several words for one click. `normaliseHeadwords` builds the list: the clicked or typed word in NFC, then that string in the lower case of the passage language, then each of those with diacritics removed. Latin and Old English are sent only after the marks are removed. Old English also tries the lower-case form with ð written as þ. The first word that comes back with at least one entry is the one that is kept. That word is a cache key. The history row does not store it.

**Lemma.** The glossary calls this the dictionary page a lookup settled on. The stored value is a string. It is the `word` of the last response the walk opened. It is empty while several form-of targets are waiting and none has been opened. It can still be an inflected form. The walk stops at three steps and leaves a further target as a link, and opening a link records that response’s `word` even when the page points onward.

A Wiktionary page of one title can hold several entries. They can differ in etymology, part of speech, and gender. With language Any they can also differ in language. The trimmer drops the etymology text, so the entries remain and the label does not. A context sentence is stored under the passage language, this title, and the sentence. Entries that share the title share that context. Wiktionary uses “lemma” for the page a form-of template points at. The kaikki extract does not use the word. It stores that target as `form_of[].word` or `alt_of[].word`.

**The title on the response.** Wiktapi’s field `word` is the title the entries belong to. For Latin and Old English that title often has no macrons. The panel shows a different string on each entry: the form tagged `canonical`, or the response title when that form is absent. The macrons come back on the canonical form. The chain stores response titles, in the order the pages were opened. The first title can already differ from the clicked word and from the word that was requested. A click on `wǣron` is requested as `wæron`, and the response title is `wæron`.

Two names were tried for these roles and set aside. “Spelling” fits every string in the list, so it names none of them. “Query” is already a database query.

### How one target is followed

Nothing is chosen from a set of different targets. The walk follows only when the page names one target.

`collectLemmas` reads the entries in the order Wiktapi returned them. Entries in a language other than the passage language are already gone, except when the passage language is Any. Inside an entry it reads senses in order. Inside a sense it reads every `form_of` word, then every `alt_of` word. A blank string is skipped. A later word that case-folds to an earlier word, in the passage language, is dropped, and the earlier characters stay. In the Spanish case, `dicho`, `dicha`, `Dicho`, and `dicha` become `dicho` and `dicha`. Under a Turkish fold, `I` and `ı` become one word, and the spelling that appeared first is the one that remains.

The list is then used as follows.

- One word left. That word is the next request. It passes through the same normalisation as a click.
- Two or more words left. The walk stops. Each remaining word becomes a link, in the order collected. The user chooses.
- No word left. The walk stops on this response.

The depth check comes first. At three steps the walk stops even when one further `form_of` remains, and that word is left as a link.

Targets are gathered across every entry on the response. A page that has one form-of target, and also an entry with a full definition and no form-of, still counts as one target. The walk follows that target. The stored title becomes the title of the later response, and the context is filed under that later title.

### Concepts

“Our term” is the word in the glossary or the code today. Where Wiktionary and Wiktapi disagree, both are given.

| Concept | Our term | Wiktionary / Wiktapi |
| --- | --- | --- |
| The form that was clicked or typed | surface | None. Wiktapi never receives this string. |
| One string sent in the path | headword | Wiktapi path parameter `word` |
| The ordered list of strings tried for one click | candidate headwords | None |
| The string that came back with at least one entry | requested headword | Wiktapi path parameter `word`. It is a cache key here, and it is not stored on the history row. |
| One response: a title and its entries | page; the code also calls the whole response `entry` when it reads `entry.word` | Wiktapi: a word response (`word`, `edition`, `entries`). Wiktionary: a page. The route summary “Full word entry” uses entry for this whole response. |
| The title of that response | page title. Every opened title is stored in `chain`. The last opened title is stored as `lemma`. | Wiktapi field `word`. Wiktionary: the page title. For Latin and Old English the title often lacks macrons. |
| A `form_of` or `alt_of` string, before it has been requested | lemma (`collectLemmas`, `pendingLemmas`) | Kaikki: `form_of[].word` and `alt_of[].word`. Wiktionary: the lemma that the form-of template points at. |
| The last response title the walk recorded | lemma | Wiktapi: that response’s `word`. Wiktionary calls this a lemma when the page is the citation form. The stored string can still be an inflected form, and it is empty while several targets are waiting. |
| The response titles opened for one click, in order | chain | None |
| One block on a response: language, part of speech, senses, sounds, and forms | entry | Wiktapi: an entry, one kaikki object. Wiktionary: a part-of-speech section under a language section. |
| The etymology of that block | None. The trimmer drops it. | Wiktionary: an etymology section. Kaikki: `etymology_text` and `etymology_number` on the entry. Two etymologies survive here only as two entries, with no label. |
| The spelling shown for one entry, with macrons restored for Latin and Old English | canonical form | Kaikki: a form tagged `canonical`. Wiktionary: the headword line. An entry can have more than one. The history row does not store it. |
| A definition, or a pointer at another word, with its tags and examples | sense | Wiktapi: a sense |
| The definition text inside a sense | gloss (`raw_glosses`, otherwise `glosses`) | Wiktapi: a gloss |
| One inflection line, including the canonical form | form | Wiktapi: a form. The forms route describes these as inflected forms. |
| The language of the passage. History and context are filed under it. | language | Wiktapi query parameter `lang`. Any omits the parameter, so the response keeps every language. |
| The language of one entry | `lang`, `lang_code` | The same field names. Under Any this language and the passage language can differ. The stored title does not record which entry language was shown. |
| Which Wiktionary the data comes from | edition (`en`) | Wiktapi path parameter `edition` |
| The sentence stored once for a passage language, a settled title, and that sentence | context sentence | None. The sentence is not sent to Wiktapi. The title in the key is the settled `lemma`, so every entry on that Wiktionary page shares the context. |
| The case fold that decides two targets are the same word | fold for the passage language | Wiktapi’s search route uses Unicode case folding. This fold is the lower case of the passage language, and in Turkish `I` and `ı` fold together. |

## Pages

### Overview

“Page” is used for several different things in this app, and the sync docs pair it with “batch” in a way that is easy to misread.

A reader page is a chunk of a saved passage, about `PAGE_SIZE` code points, with previous and next controls. The site itself is a web page. A Wiktionary lookup opens a dictionary page: one response title and its entries. Sync then reuses “page” for one `GET /api/sync` response: up to 500 rows of each kind, with cursors, until `page.<kind>.done` is true. OpenAPI says “One page per pull; one batch per push.” A batch is one `POST /api/sync` body of pending changes, also capped at 500 items per array. Both caps are the same number, `SYNC_BATCH`, so the shared constant does not mark the different jobs.

The glossary already needs “page” for the reader and for Wiktionary. Sync needs two names that cannot be mistaken for either. The suggestions below are a starting point. This file does not rename the glossary, OpenAPI, or the code.

### Concepts

“Our term” is the word in the glossary, OpenAPI, or the code today.

| Concept | Our term | Suggested term |
| --- | --- | --- |
| One chunk of a saved passage shown in the reader | page (`PAGE_SIZE`, page index) | reader page |
| The HTML document this origin serves | page (home page, this page, error page) | document |
| One Wiktapi response: a title and its entries | page; sometimes `entry` for the whole response | word response |
| The title of that response | page title | response title |
| One `GET /api/sync` response: a cursor slice of account rows | page (`page.<kind>.done`, pull page) | pull slice |
| One `POST /api/sync` body of pending changes | batch | push batch |
| The shared cap of 500 rows on a pull slice or a push batch | `SYNC_BATCH` | keep one constant, or split into `SYNC_PULL_LIMIT` and `SYNC_PUSH_LIMIT` if the caps ever differ |
| Define results kept only for the current load of the app | session cache (“this page load”) | session cache (drop “page load”) |
| A stored record that an id was deleted, so an omitted pull-slice row is not treated as gone | tombstone | tombstone (clear enough; keep) |
