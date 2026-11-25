# React progress

Living note of what has landed from `docs/reviews/react/plan.md`. The issues list stays as written. `docs/description.md` is the description of the running app.

React is 19.3. Memoization is not automatic: `reactCompiler` is unset, nothing calls `react/compiler-runtime`, and this plan does not turn the compiler on.

## Phase 1 — The open text and the open definition match before paint

Landed.

When `activeId` changes, `useLookup` clears the lookup, the stash, the click, the sentence, the alternative seed, the loading flag, and word search during render. `useLayoutEffect` bumps `lookupRequestRef` on that id. `activeIdRef`, `showFormRef`, and the cross-tab sink in `AppShell` are assigned in `useLayoutEffect`. The effect copies are gone. `react-hooks/refs` rejects writing those refs during render, which is why they are not assigned in the render body.

`WordSearchForm` keeps `useState(seed)` and is mounted with `key={seed}`. A new seed remounts the field. Typing does not change the key, so an unrelated re-render does not copy the seed back over the draft.

`docs/description.md` lookup paragraph says switching texts clears the definition on screen before the new page is shown.

Left on purpose: the React Compiler, `memo` and `useCallback`, and moving the paste draft out of `useLibrary`. Typing in that form already feels instant. `useAccount` still calls the library setters.

## Phase 2 — The list after a delete is the database

Landed.

`confirmRemoveActiveText` loads `listTexts` on the captured database after the delete attempt, including when the delete throws, and bails out if the active user is no longer that scope. `followTextRemoval` leaves the open text when it is no longer the removed id or the row is still present, opens the paste form when the removed text was open and nothing remains, and otherwise opens the last remaining id (`created_at` order).

`docs/description.md` is unchanged. Removing a text already deleted that text only.

Left on purpose: no text was deleted on the signed-in account.

Tests: `src/components/app/followTextRemoval.test.ts`. Another open text stays. A removed open text with siblings opens the last row. An empty library clears. A row that is still present stays.

## Phase 3 — The text switcher is a popover

Landed.

The menu is `popover="auto"`, toggled with `popoverTarget`, and kept in the tree. `aria-expanded` follows the `toggle` event. There is no `role="menu"`, `role="menuitem"`, or `aria-haspopup`. `aria-current` still marks the open text.

Where `position-area` is supported, the menu is anchored to the trigger (`block-end span-inline-end`) and `position-try-fallbacks` flips it at the viewport edge. `inset` and `margin` for that placement are inside `@supports`. Where it is not, the `toggle` handler and a `useLayoutEffect` set `top`, `left`, and `width` from the trigger, and scroll or resize while open updates them. The menu does not start from a 0, 0 position state.

Changing the open text or the paste form hides the popover before paint. Choosing an item hides it as well.

`docs/description.md` is unchanged. The switcher is not part of the product description.

Left on purpose: index keys on dictionary senses, and narrowing the history reload effect.

## Where the plan stands

Phases 1 through 3 are in the running app, and `docs/description.md` matches that behavior.

`npx tsc --noEmit` and `npx eslint` on the touched components passed. `npm test` is 105 tests, including the four `followTextRemoval` cases.

Checked in the browser on the existing signed-in session. The open menu sat against the trigger (its top on the trigger’s bottom, the same left edge, `position-area` in effect). Switching to another saved text closed the menu, cleared the open definition, and showed that text from page 1. Switching back restored Life of King Oswald on page 1 of 3. Word search kept the typed word across the keystrokes, and Back closed it without a lookup.

Escape and a click outside did not dismiss this menu. The same outside click also left the header menu open, and that menu already used `popover="auto"`, so the check is the automation click rather than this menu. Choosing a text did close it. No text was deleted, no new lookup was submitted, and the session was not signed out.
