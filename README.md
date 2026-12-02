# Glossamer

**Note: This commit/tag marks the end of the offline-first, multi-device sync line of development (preserved here for reference, along with its remaining issues in [docs/remaining-sync-bugs.md](docs/remaining-sync-bugs.md)). Subsequent commits will simplify Glossamer so that signed-in mode talks directly to the server via straightforward CRUD routes, while keeping local guest mode (IndexedDB) and one-time guest-to-account import on sign-in. In the end, offline/signed-in sync didn't feel worth the ongoing complexity tax on future features, given that:**

- **The custom sync engine grew to roughly 30% of the codebase and most of its state-machine complexity**
- **Each audit continued to uncover subtle seam bugs**
- **Looking up uncached words already requires a network connection**
- **This is a casual language-learning aid**
- **OAuth sign-in presents not much friction for the user**

## Table of contents

- [What is this?](#what-is-this)
- [What is it made of?](#what-is-it-made-of)
- [How does it work?](#how-does-it-work)
- [How was it made?](#how-was-it-made)
- [What lessons has it taught?](#what-lessons-has-it-taught)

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
- [Redis](https://redis.io) via [Upstash](https://upstash.com)
- [Better Auth](https://www.better-auth.com) (GitHub and Google OAuth)
- [Wiktapi](https://api.wiktapi.dev) (Wiktionary definitions)
- [Vitest](https://vitest.dev)

In its modesty, the agent has left itself of this list, so it falls to me to add:

- [Cursor](https://cursor.com/)
- [Claude](https://claude.ai/)

## How does it work?

[docs/description.md](docs/description.md)

## How was it made?

[docs/development.md](docs/development.md)

## What lessons has it taught?

[docs/lessons.md](docs/lessons.md)
