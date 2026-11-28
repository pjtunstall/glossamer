# React review

Reviewed the client UI against React 19.3.0 and `react-dom` 19.3.0, as installed, on Next.js 16.4.6. The shell is `AppShell` and the hooks in `src/components/app/`. This is a code review of render, state, and effects. It is not a performance profile.

React 19.3 does not memoize components. The package ships `react/compiler-runtime`, which is the cache helper a compiler emits into. Nothing in this app calls it. Next.js turns the compiler on only when `reactCompiler` is set in `next.config.ts` (`node_modules/next/dist/server/config-shared.d.ts`: the compiler is enabled if that option is provided). This config does not set it, and `babel-plugin-react-compiler` is not installed. `memo`, `useMemo`, and `useCallback` are still manual, and this tree uses none of `memo` or `useCallback`. That is fine. The paste form already feels instant, so this review does not ask for a compiler or for memo around the shell.

The short version: effects are still copying values that the next paint needs, and one delete applies a list captured before the `await`. The dialog `showModal` effects, the page-index adjustment during render, and the language-highlight adjustment during render are the patterns to keep.

## Findings

| Severity | Location | Issue |
| --- | --- | --- |
| Medium | `src/components/app/useLookup.ts` | Switching texts clears the open definition in an effect, after paint |
| Medium | `src/components/app/useLibrary.ts` | `activeIdRef` and `showFormRef` update in effects, so they lag the state |
| Low | `src/components/AppShell.tsx` | The cross-tab sink is copied into a ref in an effect that runs every render |
| Medium | `src/components/app/useLibrary.ts` | Removing a text writes back the list from the click, after the `await` |
| Low | `src/components/app/TextSwitcher.tsx` | The menu is measured in `useEffect`, so the first paint is at the origin |
| Low | `src/components/DefinitionPanel.tsx` | The search field copies `seed` into state in an effect |

### 1. The open definition survives the text switch until after paint

`useLookup` bumps the request generation and clears the panel in `useEffect`. Effects run after the browser paints. The reader page resets during render (`pagedTextId` in `useLibrary`), so the new text can appear beside the previous word’s entry for a frame. A response that lands in that gap still sees the previous id on the ref from finding 2.

```401:413:src/components/app/useLookup.ts
  useEffect(() => {
    lookupRequestRef.current += 1;
    // The generation bump and the panel clear have to land together, or a
    // lookup started on the previous text can paint over this one.
    // eslint-disable-next-line react-hooks/set-state-in-effect -- paired with the ref bump above
    setLookupLoading(false);
    setLookup(null);
    setStashedLookup(null);
    setLastClicked(null);
    setLastSentence("");
    setTryAlternativeSeed(null);
    setShowWordSearch(false);
  }, [activeId, setShowWordSearch]);
```

The page reset just below the refs in `useLibrary` is the same situation, handled during render. The lookup clear belongs there too: remember the previous `activeId`, and when it differs, bump the generation and clear the panel before paint.

### 2. Two refs go stale until the effect flushes

```366:372:src/components/app/useLibrary.ts
  useEffect(() => {
    showFormRef.current = showForm;
  }, [showForm]);

  useEffect(() => {
    activeIdRef.current = activeId;
  }, [activeId]);
```

`lookupIsCurrent` and the `BroadcastChannel` handler both read `activeIdRef`. Between the render that changes the text and the effect, the ref still names the previous one. `showFormRef` is how a sync decides whether to overwrite the paste draft. The dialogs already write this kind of ref during render (`openRef.current = open` in `SyncDialogs` and `AuthControls`). These two should too.

### 3. The cross-tab sink is published a render late

```36:41:src/components/AppShell.tsx
  useEffect(() => {
    remoteLibrary.current = {
      onTextMissing: lookup.onTextMissing,
      onHistory: lookup.onHistory,
    };
  }, [lookup.onTextMissing, lookup.onHistory]);
```

`onTextMissing` is a new function every render, so the effect runs every render. The listener reads the ref when a message arrives. Assign the object during render. `onHistory` is `setHistory` and is already stable.

### 4. Removing a text can put an old list back

`confirmRemoveActiveText` filters `texts` from the render that handled the click, then `setTexts` after `await deleteText`. A sync or another tab can replace the list during that wait. The write puts the snapshot back, minus the deleted id, and drops rows that arrived in between.

```270:277:src/components/app/useLibrary.ts
    const remaining = texts.filter((text) => text.id !== id);
    setTexts(remaining);
    if (remaining.length === 0) {
      setActiveId(null);
      startNewText();
    } else {
      setActiveId(remaining[remaining.length - 1]!.id);
      setShowForm(false);
    }
```

`handleSubmit` and history deletion already use the functional updater. This path should re-read `listTexts` on the captured database, the same way `reloadTextsFromDb` does, and choose the next text from those rows. If the reader has moved on to another text, leave that choice. If the delete did not remove the row, leave it on screen.

### 5. The text menu paints at 0, 0

`menuPos` starts at `{ top: 0, left: 0, width: 0 }`. The menu is portaled as soon as it opens. `useEffect` measures the trigger after paint, then moves the menu. `useEffect` is the wrong flush for layout. The header menu does not measure: it is a `popover` anchored with `position-area` (`src/app/globals.css`, `.header-menu`). The text switcher can use that. It is a list of buttons, not an arrow-key menu, so it should not keep `role="menu"` unless it grows the keyboard contract that role requires.

Anchor positioning is not what places the header menu in every browser. `position-area` is gated with `@supports` there. A browser without it needs a measurement that runs before paint (`useLayoutEffect`, or the `toggle` handler), not a first frame at the origin.

### 6. The search field resets after paint

```407:411:src/components/DefinitionPanel.tsx
  const [draft, setDraft] = useState(seed);

  useEffect(() => {
    setDraft(seed);
  }, [seed]);
```

Copying a prop into state in an effect shows the previous draft until the effect runs. `key={seed}` on `WordSearchForm` remounts the field when the seed changes and leaves it alone while the user types. The draft hook already does the during-render version of this for the language highlight (`languageQuery` against `indexedQuery`).

## Left as they are

Typing in the paste form re-renders the shell, including the header and the language list, because the draft state lives in `useLibrary`. Passing the whole `library`, `lookup`, and `account` objects means `memo` on a child would not skip that render. The React Compiler would memoize from the values a child actually reads, and it is off, as above. Typing already feels instant. This review does not move the draft, and it does not enable the compiler.

NOTE: The React compiler stays off. See [The React compiler stays off](../../reviews.md#the-react-compiler-stays-off).

`useAccount` drives the open text through `setTexts`, `setActiveId`, and `setShowForm`. The “which text is open” rule is split across two hooks. That is a boundary, not a broken render. It stays.

History reloads when the `lookup` object changes. That is what puts the new row on the list. Sense and example lists use the array index because those entries have no id and the list is replaced as a whole. `useMemo(() => textLimitLabel(), [])` wraps a constant string. `showModal` / `close` in an effect is the right tool for `<dialog>`. The `exhaustive-deps` disables on the session, online, and channel effects stay: those closures call `setState` and the sync queue, and the online listener refreshes when the user id changes.
