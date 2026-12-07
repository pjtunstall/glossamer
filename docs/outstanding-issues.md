# Outstanding issues

What [description.md](description.md) and [terminology.md](terminology.md) still leave open. Each item is listed once. The last line names the documents that state it.

Priority is how soon the item is worth changing.

- **High.** Critical bugs; anything that leaves data in an inconsistent state; security
- **Medium.** A reader can be left with a stale library, a missed lookup, or a deployment that can be driven past its stated limits; poor style of code or documentation.
- **Low.** UI style that could be better.

## Contents

- [Security](#security)
- [Overhaul terminology](#clarify-terminology) — medium
- [Overhaul documentation](#clarify-documentation) — medium

## Security

**Priority: high.**

- Force row-level security on texts, lookups, contexts, and preferences, and run app queries as a role that cannot bypass it. Set the session user id on the transaction and keep the owner role for migrations.
- Log these five account events without logging passage text: Sign-in, export, import, wipe, and close-account. (Wipe is DELETE /api/account/data. Close-account is Better Auth’s deleteUser.)

Done:

- Put the account routes behind one check so a new handler cannot skip it.
- Fail closed when the account rate-limit store is down.
- Require a recent session for export and import, as wipe already does.

Out of scope:

- Restrict which networks can open DATABASE_URL. (Requires the paid-for Scale plan on Neon, which might be a few dollars a month for a small database, and Vercel Static IPs, which costs $100 per project per month on Pro or Enterprise.)

## Overhaul terminology

**Priority: medium.**

Overhaul terminology to make it clearer. Sometimes terms are overloaded. Sometimes we need to pick one consistent term where we currently use various synonyms. See [terminology.md](terminology.md), and then update code and docs, including [glossary](glossary.md) and [openapi.yaml](../openapi.yaml).

[terminology.md](terminology.md), [glossary](glossary.md), [openapi.yaml](../openapi.yaml).

## Overhaul documentation

**Priority: medium.**

Once known issues of terminology have been fixed, overhaul the documentation to make it readable.

[description.md](description.md), [lessons](lessons.md).
