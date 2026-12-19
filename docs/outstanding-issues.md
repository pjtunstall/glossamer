# Outstanding issues

What [description.md](description.md) and [terminology.md](terminology.md) still leave open. Each item is listed once. The last line names the documents that state it.

Priority is how soon the item is worth changing.

- **High.** Critical bugs; anything that leaves data in an inconsistent state; security
- **Medium.** A reader can be left with a stale library, a missed lookup, or a deployment that can be driven past its stated limits; poor style of code or documentation.
- **Low.** UI style that could be better.

## Contents

- [Overhaul terminology](#clarify-terminology) — medium
- [Overhaul documentation](#clarify-documentation) — medium
- [Simplify the code](#simplify-the-code) — medium

## Overhaul terminology

**Priority: medium.**

Overhaul terminology to make it clearer. Sometimes terms are overloaded. Sometimes we need to pick one consistent term where we currently use various synonyms. See [terminology.md](terminology.md), and then update code and docs, including [glossary](glossary.md) and [openapi.yaml](../openapi.yaml).

[terminology.md](terminology.md), [glossary](glossary.md), [openapi.yaml](../openapi.yaml).

## Overhaul documentation

**Priority: medium.**

Once known issues of terminology have been fixed, overhaul the documentation to make it readable. (The current drafts are largely AI-generated.)

[description.md](description.md), [glossary](glossary.md).

## Simplify the code

**Priority: medium.**

Some parts of the code can be simplified without changing how the app behaves. [simplification-plan.md](simplification-plan.md) lists those slices, the tests to add first, and which slices can run in separate chats.

[simplification-plan.md](simplification-plan.md).
