# Outstanding issues

What [description.md](description.md) and [terminology.md](terminology.md) still leave open. Each item is listed once. The last line names the documents that state it.

Priority is how soon the item is worth changing.

- **High.** Critical bugs; anything that leaves data in an inconsistent state; terminology or documentation so confusing that it blocks progress.
- **Medium.** A reader can be left with a stale library, a missed lookup, or a deployment that can be driven past its stated limits.
- **Low.** A documented bound, a cache, or a choice that leaves saved texts in place.

## Contents

- [Clarify terminology](#clarify-terminology) — high
- [Clarify documentation](#clarify-documentation) — high
- [Changes are not synced between devices](#changes-are-not-synced-between-devices) — high

## Clarify terminology

**Priority: high.**

We need to clarify our terminology, as detailed in [terminology.md](terminology.md), and then update code and docs, including [glossary](glossary.md) and [openapi.yaml](../openapi.yaml).

[terminology.md](terminology.md), [glossary](glossary.md), [openapi.yaml](../openapi.yaml).

## Clarify documentation

**Priority: high.**

Overhaul documentation to make it readable.

[description.md](description.md), [lessons](lessons.md).

## No realtime sync between devices

**Priority: high.**

Nothing pushes a library change to another device.

A signed-in device does pick up texts. It does that on a reload, and when a tab regains focus or becomes visible with the paste form closed, at most once every 30 seconds. That refresh downloads every passage. History, context sentences, and preferences stay as they were. A reload also loads preferences, and history loads for the text that is open. Until one of those happens, the other device stays stale.

**Current behavior.** Saving a text returns that one stored text. Recording or promoting a lookup returns that lookup and its context sentences. Deleting a text or a history row returns `{ ok: true }`. A missed lookup, a text edit that changes nothing, a preference change, and sign-out do not tell any other tab that something changed. Cached definitions in `glossamer-definitions` stay on this browser either way.

- **Same browser.** After a text is created, saved with a change, or deleted, after a lookup is recorded, promoted, or deleted, and after an import, a guest merge, a clear, or closing the account, that tab posts `{ tabId, userId }` on `BroadcastChannel("glossamer.library")`. The message does not say what changed. Every other tab and window of this browser with the same user id accepts it, and two signed-out tabs count as the same user. The receiving tab loads every saved text, passage included. If the text it has open is still there, it then loads every lookup for that text’s language and replaces its history with that list. If the open text is gone, it clears the history and the open definition. This runs at once. It is not throttled, and it still runs while the paste form is open. Signed out, those reads come from `glossamer-guest`. Signed in, they are `GET /api/texts` and `GET /api/lookups?lang=`. The context-sentence list and preferences are not part of this reload. A tab on another device never receives the message.

- **Another device.** A signed-in tab reloads texts when its window gains focus or the document becomes visible, if the paste form is closed and at least 30 seconds have passed since the last such reload (`FOCUS_REFRESH_INTERVAL_MS`). The request is `GET /api/texts`: every saved text, full passage included, changed or not. The open text stays open when its id is still in the list, so an edit to that passage shows up. History, context sentences, and preferences are left as they are. History loads again only when the open text’s id or language changes, including when that text was deleted and another one opens. A signed-out tab does not do this refresh. Two idle signed-in windows on different devices stay as they are until one regains focus or visibility, or reloads.

[description.md](description.md) (storage and network model). The plan is [cross-device-sync.md](cross-device-sync.md).
