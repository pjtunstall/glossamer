# Style progress

The reader shell was one 2,260-line component. The rest of `src` is already small modules with named exports, and the only other file over about 500 lines that is still one unit is `DefinitionPanel.tsx` (the entry, history, and search views for one panel). `runSync.ts`, `unsynced.ts`, and `exportImport.ts` are long because each is one job. Those stay as they are. `auth-client.ts` and `auth-providers.ts` are the only kebab-case modules under `src/lib`; renaming them would only churn imports.

## What landed

`AppShell` is the composition root. The pieces live in `src/components/app/`.

- `useLibrary` owns texts, the open page, sync, and the paste draft.
- `useLookup` owns the definition panel and history.
- `useAccount` owns sign-in choice, sign-out, clear, close, import, and export.
- Header, dialogs, definitions column, reader column, text switcher, and the info and legal copy are separate components.

Enter in the language field and the import banner text are pure functions, with tests in `languageFromEnter.test.ts` and `importNote.test.ts`.

Switching texts resets the reader to page 0 before paint, including when the new text has fewer pages. The old effect could lose that reset to the “page past the end” clamp. The language label shown in the form comes from the loaded list when that list has the code. The empty paragraph in the legal notice is gone.

`npx tsc --noEmit`, `npx eslint` on `src/components/AppShell.tsx` and `src/components/app`, and `npm test` (101 tests) passed. In the running app: the signed-in reader, history, info, legal notice, header menu, new-text form (opened and cancelled), and the text switcher all rendered. No text was saved, removed, or switched.
