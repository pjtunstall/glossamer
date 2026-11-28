# Reviews

- [Overview](#overview)
- [Left on purpose](#left-on-purpose)
  - [Two open devices meet on the next sync](#two-open-devices-meet-on-the-next-sync)
  - [Highlighting marks the clicked surface](#highlighting-marks-the-clicked-surface)
  - [Definitions stay in this browser](#definitions-stay-in-this-browser)
  - [A text body is written once](#a-text-body-is-written-once)
  - [Removing a text leaves that language’s history](#removing-a-text-leaves-that-languages-history)
  - [The tombstone cap drops the oldest](#the-tombstone-cap-drops-the-oldest)
  - [Rate limits are per isolate](#rate-limits-are-per-isolate)
  - [The text cap is a shared estimate](#the-text-cap-is-a-shared-estimate)
  - [A timed-out request is not retried](#a-timed-out-request-is-not-retried)
  - [The React compiler stays off](#the-react-compiler-stays-off)
  - [The database stays off the public internet](#the-database-stays-off-the-public-internet)

## Overview

I asked Grok 4.7 High to perform the following reviews, in this order:

- `docs/reviews/correctness`
- `docs/reviews/security`
- `docs/reviews/style`
- `docs/reviews/react`

Each review consisted of a report of issues, `.../issues.md`, a `.../plan` to fix them, and implementation (`.../progress`), as described in the documents named `issues`, `plan`, and `progress` in those folders. After this, Fable 5.2 High did the independent reviews described in `docs/reviews/fable/correctness.md` and `docs/reviews/fable/security.md`. Fable's reviews covered all of the above topics in one sweep. Finally, Grok 4.7 High implemented Fable's recommendations.

## Left on purpose

Each `issues` document still holds the original findings. Where we kept a finding, that section has a note pointing here. This section indexes those decisions and the reasons for them.

### Two open devices meet on the next sync

Two devices that are both open learn about each other on the next sync. Tabs in this browser reload after a local change.

Continuous sync while both devices are open is later work, not a repair. The correctness plan marks it out of scope, and `docs/plan.md` lists it under “After the MVP.” The correctness progress note repeats that it is still later work.

### Highlighting marks the clicked surface

Highlighting marks the word that was clicked. It does not mark every inflected form of that word.

Marking every form is later work. `docs/plan.md` describes it under “After the MVP,” and then sets aside a related idea: highlighting the last few lemmas with decreasing emphasis, because a highlight is clearer when it is either on or off. The correctness plan marks “highlighting every inflected form” out of scope, as a future feature rather than a repair.

### Definitions stay in this browser

Definitions are kept in this browser. They are not copied to the account.

A shared definitions table is the fallback in `docs/plan.md` if Wiktapi proves slow or unreliable. The original plan also says definitions are never stored remotely. The correctness plan marks a shared server-side cache out of scope. The correctness progress note leaves it as later work.

### A text body is written once

A text body is not rewritten in place. A title can change. A stored miss can become a hit on the same history row. A different body for an existing id is parked.

Insert-once is a product rule from the correctness plan: a title update is a real edit, and the body, the lookup surface, the lemma, and the status are not revised in place. The progress note says the content of an existing id is still not updated. The two exceptions were built. A stored miss is retried and, on a hit, updates that same row. A push of an id the server already holds is accepted only when the body matches; a different body is a conflict and stays parked.

### Removing a text leaves that language’s history

Removing a text leaves lookup history and context sentences for that language. They are shared by every text in the language. The delete confirmation says so.

The correctness plan keeps that sharing. Deleting a text does not by itself remove the language’s history or contexts. The bug that was fixed is the other case: deleting the last history row that used a context sentence removes that sentence.

### The tombstone cap drops the oldest

Tombstones are capped at 30,000 per user. Past the cap, the oldest tombstone is dropped and that id can be created again. The deletion just made is the one that is kept.

The security review found that tombstones grew without a limit. The security plan’s answer is this cap. Dropping the newest deletion would lose the deletion the user just made. Refusing a tombstone for an id the server has never stored would let a create that is already in flight put the row back. Fable later noted that an evicted id can be inserted again. That finding was left unchanged: the cap is the documented limit, it is per user, and it is not an authorization hole.

### Rate limits are per isolate

The sync, define, languages, and auth limiters each keep their counters in the process. A deployment that runs many isolates multiplies the allowance.

The security plan keeps the dictionary bucket process-local. It does not add Redis, a counter shared across isolates, or a per-IP limit in the app. Fable then added inbound limits for sync, define, and languages, each one per isolate, and left Better Auth’s limiter as it is. That limiter is in memory, per isolate, and the app has no shared store to put it in. The auth finding is low impact because sign-in is OAuth only.

### The text cap is a shared estimate

The “20 MB” text cap is the same formula on the browser and in Postgres: Unicode code points times two. A character that occupies four bytes still counts as two, so a passage heavy with emoji can sit under the cap while weighing more than that name suggests.

Fable marked this informational. The two sides agree, and the figure is a shared estimate rather than a measurement of bytes. The description already says so. The finding was left unchanged.

### A timed-out request is not retried

A request that hits its deadline is not retried automatically. The user retries, or a later action syncs. The dictionary token bucket may wait a few seconds, measured from the call, and then refuse. That wait is one delay. It is not a retry loop.

The correctness review treated the absence of automatic retry as intentional. The gap was that a fetch which never returned never became an error. The deadline was added. The no-retry rule was kept, in the correctness plan and again in the security plan for the bucket.

### The React compiler stays off

The React compiler stays off. The paste form has no manual memoization around it, and the draft stays in the form.

React 19.3 does not memoize by itself, and typing in the paste form already feels instant. The React plan says so, leaves the compiler out of scope, and does not add `memo` or `useCallback`. The same note is in the React issues list, under “Left as they are,” and in the React progress note.

### The database stays off the public internet

Nothing in the app exposes a public URL whose job is to run a query. Keeping the database off the open internet remains a deploy setting.

The security review found a public health check that opened a connection and returned the driver error. That route was removed. Reachability stays a property of migrations and of signed-in sync. The security plan leaves a network allow-list out of scope: the database should still not be reachable from the open internet, and that is a deploy setting, not another route.
