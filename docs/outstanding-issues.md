# Outstanding issues

What [description.md](description.md) and [terminology.md](terminology.md) still leave open. Each item is listed once. The last line names the documents that state it.

Priority is how soon the item is worth changing.

- **High.** Critical bugs; anything that leaves data in an inconsistent state; terminology or documentation so confusing that it blocks progress.
- **Medium.** A reader can be left with a stale library, a missed lookup, or a deployment that can be driven past its stated limits.
- **Low.** A documented bound, a cache, or a choice that leaves saved texts in place.

## Contents

- [Clarify terminology](#clarify-terminology) — high
- [Clarify documentation](#clarify-documentation) — high
- [Two open devices refresh on focus, not live push](#two-open-devices-refresh-on-focus-not-live-push) — low
- [Removing a text leaves that language’s history](#removing-a-text-leaves-that-languages-history) — low
- [Highlighting marks the clicked surface](#highlighting-marks-the-clicked-surface) — low
- [The parchment background is undecided](#the-parchment-background-is-undecided) — low

## Clarify terminology

**Priority: high.**

We need to clarify our terminology, as detailed in [terminology.md](terminology.md), and then update code and docs, including [glossary](glossary.md) and [openapi.yaml](../openapi.yaml).

[terminology.md](terminology.md), [glossary](glossary.md), [openapi.yaml](../openapi.yaml).

## Clarify documentation

**Priority: high.**

Overhaul documentation to make it readable.

[description.md](description.md), [lessons](lessons.md).

## Two open devices refresh on focus, not live push

**Priority: low.** There is no live WebSocket/SSE push between devices, though returning focus or visibility to an open signed-in tab refreshes saved texts (throttled to at most once every 30 seconds while not editing). Two idle screens sitting open side-by-side stay as they are until one regains focus or reloads.

A tab in this browser reloads texts and history immediately after an import, save, deletion, or clear in another tab of the same browser (`BroadcastChannel`).

[description.md](description.md) (storage and network model).
