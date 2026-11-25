# Glossamer

## Table of contents

- [What is this?](#what-is-this)
- [What is it made of?](#what-is-it-made-of)

## What is this?

Glossamer is a reading app for language learners. Paste a passage, pick its language, and click a word to see its English Wiktionary definition beside the text.

You can use it in Guest Mode, without signing in. In that case, your data is saved in the browser. That data includes the passage and a list of the words you've looked up, along with some context for each.

Alternatively, you can sign in with GitHub or Google. This allows your data to be stored in the cloud and synced across devices.

## What is it made of?

- [Next.js](https://nextjs.org) (App Router) and React
- [TypeScript](https://www.typescriptlang.org)
- [Tailwind CSS](https://tailwindcss.com)
- [Dexie](https://dexie.org) / IndexedDB (local storage)
- [Neon](https://neon.tech) Postgres via [Drizzle](https://orm.drizzle.team)
- [Better Auth](https://www.better-auth.com) (GitHub and Google OAuth)
- [Wiktapi](https://api.wiktapi.dev) (Wiktionary definitions)
- [Vitest](https://vitest.dev)
