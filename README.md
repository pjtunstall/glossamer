# Glossamer

## Table of contents

- [What is this?](#what-is-this)
- [What is it made of?](#what-is-it-made-of)
- [How does it work?](#how-does-it-work)
- [What remains to be done?](#what-remains-to-be-done)
- [Credits](#credits)

## What is this?

Glossamer is a reading app for language learners. Paste a passage, pick its language, and click a word to see its English Wiktionary definition beside the text.

You can use it in Guest Mode, without signing in. In that case, your texts, lookup history, context sentences, and preferences stay in this browser.

Alternatively, you can sign in with GitHub or Google. When signed in, your library and preferences are saved directly to your account in Postgres. The first time you create an account, if this browser already has saved texts, you can bring them into the account or leave them in the browser. Signing in to an account you already have does not ask; those texts stay here until you sign out.

## What is it made of?

- [Next.js](https://nextjs.org) (App Router) and React
- [TypeScript](https://www.typescriptlang.org)
- [Tailwind CSS](https://tailwindcss.com)
- [Dexie](https://dexie.org) / IndexedDB (guest storage and shared local definition cache)
- [Neon](https://neon.tech) Postgres via [Drizzle](https://orm.drizzle.team) (signed-in account storage)
- [Redis](https://redis.io) via [Upstash](https://upstash.com) (shared rate limiting and event-stream for cross-device synchronization)
- [Better Auth](https://www.better-auth.com) (GitHub and Google OAuth)
- [Wiktapi](https://api.wiktapi.dev) (Wiktionary definitions)
- [Vitest](https://vitest.dev)

## How does it work?

[docs/description.md](docs/description.md)

## What remains to be done?

I'd like to revise the terminology (in variable names and documentation) for clarity, and rewrite the current sloppy documentation.

## Credits

Definitions come from [Wiktionary](https://en.wiktionary.org/) via Alex Lichter's own hosting of his open-source [Wiktapi](https://api.wiktapi.dev) API. Wiktapi serves Wiktionary data processed by [Kaikki](glossary.md#kaikki). All Wiktionary data is made available under the [Creative Commons Attribution-ShareAlike 4.0 International](https://creativecommons.org/licenses/by-sa/4.0/) licence (CC BY-SA 4.0).

The [documetation rules for agents](.cursor/rules/documentation.mdc) are based on Clark, Martin, and Mahowald (2026): [Why is AI-generated language so hard to understand](https://arxiv.org/html/2610.29162v1).
