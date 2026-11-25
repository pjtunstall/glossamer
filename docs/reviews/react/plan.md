# Plan: fixing the React review

Work through the issues in `docs/reviews/react/issues.md` in the order below. Later phases assume the earlier ones are in place. In particular, do not re-read the text list after a delete until `activeIdRef` is updated during render, because the follow-up decision reads that ref after the `await`.

`docs/description.md` is the description of the app as it runs. Update it in the **same change** as the behaviour it describes. Do not leave a phase “done” with the code and the doc disagreeing. `plan.md` is the original design note, not the living spec; leave it unless a phase makes one of its sentences actively misleading, in which case correct that sentence rather than rewriting the build history.

After each phase, update `docs/reviews/react/progress.md` in the same change: what landed, what was left on purpose, and which description sections changed. Do not leave the progress note a phase behind.

Each phase lists the end state, the work, how to know it holds, and the description sections to edit. Ship one phase per change so a regression has a small surface.

---

## Decisions this plan already makes

These are the rules the implementation should follow. They replace the accidental timing the review found.

1. **State the next paint needs is adjusted before paint.** A text switch clears the open definition and the word-search flag during render, so the committed tree does not include the previous entry. `activeIdRef`, `showFormRef`, the lookup generation, and the cross-tab sink are written in `useLayoutEffect`. That flush runs before paint and before the browser can deliver a click or a `BroadcastChannel` message. `react-hooks/refs` (eslint-config-next on React 19) rejects writing a ref during render, which is why these are not assigned in the render body.
2. **Effects stay for subscriptions and for `<dialog>.showModal()`.** The session load, the online listener, the `BroadcastChannel` listener, and the modal dialogs are unchanged.
3. **After a delete, the list on screen is `listTexts` of the database the delete used.** The next text is the last row by `created_at` when the deleted text was still the open one and the row is gone. If the reader has moved to another text, that choice stays. If the row is still in the database, it stays on screen.
4. **The text switcher is a popover, like the header menu.** Light dismiss and Escape come from `popover="auto"`. It is not `role="menu"`. Where `position-area` is supported, CSS anchors it to the trigger and flips it at the viewport edge. Where it is not, the `toggle` handler and `useLayoutEffect` place it before paint.
5. **A new search seed remounts the field.** `key={seed}` on `WordSearchForm`. Typing does not change the key.
6. **The React Compiler stays off.** React 19.3 does not memoize by itself, and `reactCompiler` is unset. Typing in the paste form already feels instant. This plan does not add `memo` or `useCallback`, and it does not move the draft out of `useLibrary`.
7. **`useAccount` keeps calling the library setters.** The boundary in the review is not a broken render.

Out of scope: enabling the React Compiler, splitting draft state so keystrokes skip the header, index keys on dictionary senses, and narrowing the history reload effect.

---

## Phase 1 — The open text and the open definition match before paint

**Why first.** The delete follow-up in Phase 2 reads `activeIdRef` after an `await`. That ref has to already be the text on screen, which a layout effect guarantees once the await yields. The lookup generation has to move before a late response can paint.

**End state.**

- When `activeId` changes, `useLookup` remembers the previous id and, during render, clears the lookup, the stash, the click, the sentence, the alternative seed, the loading flag, and word search. `useLayoutEffect` bumps `lookupRequestRef` on that same id.
- `activeIdRef.current` and `showFormRef.current` are assigned in `useLayoutEffect`. The `useEffect` copies are gone.
- `AppShell` assigns `remoteLibrary.current` in `useLayoutEffect`. The `useEffect` copy is gone.
- `WordSearchForm` takes `key={seed}` and does not copy `seed` in an effect. The same seed keeps the draft the user is typing.

**Work.** `src/components/app/useLookup.ts`, `src/components/app/useLibrary.ts`, `src/components/AppShell.tsx`, `src/components/DefinitionPanel.tsx`.

**Done when.** Switching texts shows the new page with an empty definition panel, with no effect left that clears the panel. A lookup started on the previous text cannot pass `lookupIsCurrent` after the switch. The search field still opens with the seed, and editing it does not reset on an unrelated re-render.

**Description.** The sentence that says switching texts drops a late definition. Say that the definition already on screen is cleared before the new page is shown.

---

## Phase 2 — The list after a delete is the database

**Why now.** Phase 1 makes `activeIdRef` safe to read after the delete’s `await`. Re-reading the list before that would still decide the next text from a ref that lagged.

**End state.**

- `confirmRemoveActiveText` loads `listTexts` on the captured database after the delete attempt, including when the delete throws.
- It bails out if the active user is no longer the captured scope.
- `followTextRemoval(rows, removedId, currentId)` chooses the follow-up: unchanged when the open text is no longer `removedId` or the row is still present; cleared when it was open and nothing remains; otherwise the last remaining id.
- Cleared calls `startNewText`. Opened sets that id and closes the form. Unchanged only stores the fresh rows.

**Work.** `src/components/app/followTextRemoval.ts`, `src/components/app/useLibrary.ts`.

**Done when.** A test covers unchanged, cleared, and opened. A delete that overlaps a newer list does not write the pre-delete snapshot. The empty library still opens the paste form.

**Description.** No change. Removing a text already deletes that text only, and the other tab already reloads from the database. This phase makes this tab do the same.

---

## Phase 3 — The text switcher is a popover

**Why last.** Independent of the lookup and the delete. It is the remaining effect that runs too late for the paint it affects.

**End state.**

- The menu is `popover="auto"`, toggled with `popoverTarget`, and kept in the tree (no portal). `aria-expanded` follows the `toggle` event.
- No `role="menu"`, `role="menuitem"`, or `aria-haspopup`. `aria-current` still marks the open text.
- With `position-area`, the menu is anchored to the trigger (`block-end span-inline-end`), with `position-try-fallbacks` so it flips at the viewport edge. `inset` and `margin` for that placement live inside `@supports`.
- Without `position-area`, the `toggle` handler and a `useLayoutEffect` set `top`, `left`, and `width` from the trigger, and a scroll or resize while open updates them. The menu does not use a position state that starts at 0, 0.
- Changing the open text or the paste form hides the popover before paint. Choosing an item hides it as well.

**Work.** `src/components/app/TextSwitcher.tsx`, `src/app/globals.css`.

**Done when.** Opening the switcher shows the menu next to the trigger, Escape and a click outside close it, and choosing a text closes it and shows that text. A browser without `position-area` does not flash the menu at the corner.

**Description.** No change. The switcher is not part of the product description.

---

## What to update in `docs/description.md`, by section

| Section | Phases |
| --- | --- |
| Lookup paragraph: switching texts drops a late definition | 1 |

If a phase’s behaviour turns out different from this plan, change this plan and the description together before merging, so the review does not become a third source of truth.

## Tests

Vitest is installed (`npm test` runs `vitest run`). Follow the correctness plan: write the pure function first, and treat a red test as the start of that phase. Do not render `AppShell` to prove a ref assignment, and do not add a browser suite per phase.

| Phase | Write first | Leave to a manual pass |
| --- | --- | --- |
| 1. Before paint | None. The adjustment is render timing of hooks that close over the shell. | Switch texts and confirm the previous definition is gone. Open word search, type, and confirm the field keeps the letters. |
| 2. Delete list | `followTextRemoval`: another open text stays, a deleted open text with siblings opens the last row, an empty library clears, a row that is still present stays. | Do not delete a text on the live account. |
| 3. Popover | None. Placement is layout. | Open the switcher, dismiss it with Escape and with a click outside, and choose a text if more than one is already saved. |
