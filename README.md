# Glossamer

## Table of contents

- [What is this?](#what-is-this)
- [What is it made with?](#what-is-it-made-with)
- [How does it work?](#how-does-it-work)
- [What remains to be done?](#what-remains-to-be-done)
- [Credits](#credits)

## What is this?

Glossamer is a reading app for language learners. Paste a passage, pick its language, and click a word to see its English Wiktionary definition beside the text.

You don't need an account to use it. If you prefer not to sign in, your texts, lookup history, context sentences, and preferences stay in the browser.

Alternatively, you can sign in with GitHub or Google. In that case, your data will be saved to the cloud and synced across your devices.

## What is it made with?

- [Next.js](https://nextjs.org) App Router and [React](https://react.dev/)
- [TypeScript](https://www.typescriptlang.org)
- [Tailwind CSS](https://tailwindcss.com)
- [Dexie](https://dexie.org) / IndexedDB (guest storage and shared local definition cache)
- [Neon](https://neon.tech) Postgres via [Drizzle](https://orm.drizzle.team) (signed-in account storage)
- [Redis](https://redis.io) via [Upstash](https://upstash.com) (shared rate limiting and event-stream for cross-device synchronization)
- [Better Auth](https://www.better-auth.com) (GitHub and Google OAuth)
- [Wiktapi](https://api.wiktapi.dev) (Wiktionary definitions)
- [Vitest](https://vitest.dev) on [Vite](https://vite.dev/) (unit tests; `npm test` also type-checks)
- [Cursor](https://cursor.com) (IDE and agents)

## How does it work?

There is a detailed, but as-yet largely AI-generated [description](docs/description.md). When I have time, I'd like to review this and rewrite anything that's still hard to read.

## What remains to be done?

- Clarify the terminology in variable names and documentation
- Edit the [docs/description](docs/description.md)
- Simplify the code, following the [simplification plan](docs/simplification-plan.md)

See further: [docs/outstanding-issues.md](docs/outstanding-issues.md).

## Credits

Definitions come from [Wiktionary](https://en.wiktionary.org/) via Alex Lichter's own hosting of his open-source [Wiktapi](https://api.wiktapi.dev) API. Wiktapi serves Wiktionary data processed by [Kaikki](glossary.md#kaikki). All Wiktionary data is made available under the [Creative Commons Attribution-ShareAlike 4.0 International](https://creativecommons.org/licenses/by-sa/4.0/) licence (CC BY-SA 4.0).

The [documetation rules for agents](.cursor/rules/documentation.mdc) are based on Clark, Martin, and Mahowald (2026): [Why is AI-generated language so hard to understand](https://arxiv.org/html/2610.29162v1).
