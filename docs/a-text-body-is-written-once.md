# A text body is written once

This note explains the [outstanding issue](outstanding-issues.md#a-text-body-is-written-once) of the same name: what "written once" means, why titles are treated differently from passage text and language, how ordinary edits and tombstones work, when a conflict can happen, and why a conflict can block sign-out.

## The rule in plain terms

Every passage, lookup, and [context sentence](glossary.md#context-sentence) has a unique ID. Once the server ([Neon](glossary.md#neon)) stores a row under a given ID, it will never overwrite that row's core data with a later upload of the same ID.

That rule is about **IDs**, not about the words in a passage. It does not mean you can never edit a passage, and it does not mean the server blocks duplicate passages. It only means that a single ID keeps whatever content first landed on the server under that ID.

There are two exceptions where an existing ID *is* updated in place on the server:

- **Passage titles.** Renaming a passage updates the `title` column on the same row.
- **A lookup that missed and later succeeded.** If a history row was stored as `not_found` (for example, from an older version or an import) and clicking it again now finds a Wiktionary entry, that same ID is updated in place to `found`, with its [lemma](glossary.md#lemma) and definition chain filled in.

Everything else — a passage's body and language, a lookup's [surface](glossary.md#surface) and sentence, and a context sentence — is written once per ID.

## How normal edits work

Because a synced passage is not rewritten in place, Glossamer handles edits in three different ways depending on what changed and whether the passage has reached the server yet:

- **Before the passage has ever synced:** Editing anything (title, language, or text) updates the local row in [IndexedDB](glossary.md#indexeddb) under the same ID. The server has never seen that ID yet, so there is nothing to conflict with.
- **After it has synced, if you change only the title:** The row keeps its ID and is marked [dirty](glossary.md#dirty). On the next [push](glossary.md#push), Glossamer sends a dedicated title update, and the server updates only the title.
- **After it has synced, if you change the passage text or language:** Glossamer does not rewrite the old ID. Instead, in one local transaction, it deletes the old row, records a [tombstone](glossary.md#tombstone) for the old ID, and saves your edited passage under a brand-new ID. On the next push, the browser sends that pair together as a replacement. The server runs one Postgres transaction that deletes the old passage, records its tombstone, and inserts the new passage. If anything fails (such as a storage quota limit), the transaction rolls back so the server keeps the old passage and your browser keeps the edit to try again.

Because normal edits create a new ID, editing a passage in everyday use does **not** cause a same-ID conflict.

### Why titles update in place, while language and body do not

At first glance, a passage's language looks like metadata in the same way its title does. Glossamer separates them for two reasons: what each field means to the app, and what happens when two devices sync.

- **A title is just a label — and Glossamer changes titles automatically.** Renaming a passage does not change the passage itself. Glossamer also appends suffixes (`" 2"`, `" 3"`, and so on) automatically whenever two passages would otherwise share a title. If every rename had to mint a new ID and tombstone the old one, two devices renaming the same synced passage could each replace the old ID with a different new ID — and both replacements could succeed, leaving two copies of the same words under different titles. Every rename or automatic suffix would also re-upload the full text and spend a tombstone. Updating the title in place keeps renames cheap and lets devices converge on a single row, where the later accepted title wins.
- **Language is part of the passage's identity.** Lookup history and context sentences belong to a language, not to a passage ID. Changing a passage's language attaches it to a different history pool, which is a substantive change in a way that renaming is not. Sync therefore checks the passage text and language together when deciding whether two copies of an ID match. And unlike title disambiguation, changing a passage's language is a rare, deliberate edit — so paying the cost of a tombstone and re-uploading the passage under a new ID is acceptable.

Treating titles the same way as language and body would not prevent same-ID conflicts either, because titles are already excluded from the conflict check.

### What role tombstones play

Tombstones exist for syncing. When your browser pulls your account from Neon, the server sends rows in chunks of up to 500 at a time, and a download can stop partway through or race with an upload from another device. Because of that, a row being absent from a download cannot be treated as proof that it was deleted — it might simply be in a later chunk, or never have reached the server yet.

A [tombstone](glossary.md#tombstone) is an explicit record that an ID was deleted. It does two jobs:

- **It tells other devices to remove the row.** When another browser pulls the tombstone, it deletes its local copy of that ID.
- **It stops a deleted row from coming back.** Once Neon records a tombstone for an ID, it refuses any later insert for that same ID, so an older upload that was still in flight cannot resurrect it.

Replacing a synced passage after a text or language edit uses the exact same mechanism: tombstoning the old ID is how the retirement travels to your other devices.

## Uploading the same ID again — vs. uploading the same text under a new ID

Two questions come up quickly here: what happens if the **same ID** gets uploaded twice, and what happens if the **same text** gets uploaded under a **different ID**?

### Same ID uploaded a second time

When the browser pushes a row whose ID already exists on Neon, Postgres uses `INSERT ... ON CONFLICT DO NOTHING`. The existing row on Neon is **never overwritten**, and **no tombstone** is written.

Next, the server reads the row already stored in Neon and compares its immutable fields against the incoming row:

| Row type | Fields that must match | Ignored on a re-insert |
| --- | --- | --- |
| Passage (text) | `language`, `languageLabel`, `content` | `title`, `createdAt` |
| Lookup | `language`, `edition`, `surface`, `sentence`, `lemma`, `status`, `chain` | `lookedUpAt` |
| Context sentence | `language`, `lemma`, `sentence` | `createdAt` |

One of two things happens next:

- **The fields match.** The server lists the ID as "accepted" in its response. Nothing changed on Neon — the incoming insert was silently ignored because Neon already had that exact row. "Accepted" simply tells this browser: *the server already has this, so mark your local row as synced and stop sending it.* (Note that if only the passage's title differed on a re-insert, the incoming title is discarded along with the ignored insert; title changes only take effect when sent as title updates.)
- **The fields do not match.** The server leaves its stored row untouched and rejects the upload with a `conflict` error. This is a **same-ID conflict**.

### Same text uploaded under a different ID

Because the rule checks the **ID** rather than the passage text, uploading the exact same passage under a new ID simply creates a second, separate passage in your library. Lookups behave the same way: the same word and sentence under a new ID become a separate history row.

[Context sentences](glossary.md#context-sentence) are the one exception. Neon enforces uniqueness on `(language, lemma, sentence)` per user. If the same context sentence arrives under a new ID, Neon keeps the ID it already stored and tells the browser to drop the duplicate ID in favor of the existing one.

## When a same-ID conflict actually happens

Normal editing cannot trigger a same-ID conflict because a text or language edit on a synced passage creates a new ID.

Bringing guest rows into your account on sign-in avoids same-ID conflicts as well, though it follows a simpler rule than editing: **a guest merge never modifies an existing account row**, not even its title or language. If a guest row happens to share an ID with a row already in your account, Glossamer compares them:

- If the content matches, the guest copy is skipped and the account row stays as it is.
- If the content differs, the guest copy is saved alongside the account row under a brand-new ID.

(One small quirk: when merging passages, Glossamer checks only the passage words and ignores the title and language. So a guest passage with the same ID and identical words is skipped even if its language differed — unlike sync and editing, which treat language as part of the passage's identity. Lookups and context sentences *do* include language in the guest-merge check.)

In practice, only two situations can produce a same-ID conflict:

1. **Importing a backup file while signed in.**
   A signed-in import replaces your account with the file's contents. For every server ID that is *missing* from the file, the browser writes a tombstone so the server deletes it. For every row *in* the file, the browser saves it locally as unsynced and pushes it on the next [sync](glossary.md#sync).

   If an ID exists in both the file and your account, no tombstone is written. When the browser pushes that row, Neon compares it against the copy it already holds. If the fields match, Neon accepts it and moves on. If any compared field differs, Neon rejects it as a conflict. This can happen if you edited the JSON file by hand, or if you import an older backup — for example, a backup where a lookup was still `not_found`, after your account had already re-looked it up and updated it to `found`. (A title-only difference in the file does not cause a conflict.)

2. **A lost sync response followed by a local edit.**
   Suppose you save a new passage and the browser pushes it to Neon. Neon stores the row, but the response never makes it back to your browser (because the connection dropped, timed out, or the tab closed). Your browser still believes the passage has never been synced.

   If you then edit that passage's text or language before the next sync, the browser sees an unsynced row and overwrites it locally under the **same ID** instead of minting a replacement ID. On the next sync, the browser uploads the edited text under the original ID. Neon already holds the original text under that ID, so it rejects the upload as a conflict.

   The same race can happen to a lookup: if a `not_found` lookup reached Neon without the browser recording that it synced, and you then click it and get a hit, the browser sends it as a new `found` insert rather than as a miss-to-hit update. That insert conflicts with the `not_found` row already in Neon.

## What happens when a conflict occurs

When the server rejects a row with `conflict`, this browser marks it as a [parked row](glossary.md#parked-row):

- The row stays in this browser's [IndexedDB](glossary.md#indexeddb), while the server keeps its own version.
- Future sync batches skip the parked row so it does not block other uploads.
- Glossamer shows a notice naming the item and letting you know it stays on this device until you delete it or try again.
- **Sign-out is blocked while any parked row remains.** Signing out normally uploads pending work and then wipes this browser's copy of your account database. Glossamer refuses to sign you out while a parked row exists so it does not silently destroy your only copy of that local row.

Because Neon still holds the conflicting version under that ID, clicking "Try again" will hit the same conflict again. To clear the blockage and sign out, the user has to delete the parked item (copying its text into a new passage first if they want to keep it).

## Why this is an open issue

Across devices, Glossamer already converges cleanly on deletions (via [tombstones](glossary.md#tombstone)) and on titles, and normal edits of synced passages safely replace old IDs with new ones. What it does **not** do is merge or automatically resolve two different bodies that share an ID. That leaves the rare same-ID conflict cases above with a parked row that blocks sign-out until the user clears it manually.
