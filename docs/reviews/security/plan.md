# Plan: fixing the security review

Work through the issues in `docs/reviews/security-issues.md` in the order below. Later phases assume the earlier ones are in place. In particular, do not admit more Wiktapi fetches until each fetch refuses redirects and stops reading past a fixed size, and do not cap tombstones by dropping the delete the user just made.

`docs/description.md` is the description of the app as it runs. Update it in the **same change** as the behaviour it describes. Do not leave a phase “done” with the code and the doc disagreeing. `plan.md` is the original design note, not the living spec; leave it unless a phase makes one of its sentences actively misleading, in which case correct that sentence rather than rewriting the build history.

After each phase, update `docs/security-progress.md` in the same change: what landed, what was left on purpose, and which description sections changed. Do not leave it a phase behind.

Each phase lists the end state, the work, how to know it holds, and the description sections to edit. Ship one phase per change so a regression has a small surface.

---

## Decisions this plan already makes

These are the rules the implementation should follow. They replace the open choices in the review.

1. **`GET /api/health/db` is removed.** Nothing in the app calls it. Database reachability stays a property of migrations and of signed-in sync, not of a public URL. There is no replacement route and no shared secret on a health URL.
2. **The document cannot be framed.** `Content-Security-Policy: frame-ancestors 'none'` and `X-Frame-Options: DENY`. This plan does not add a script CSP. A nonce policy can wait until there is a reason to lock scripts down; framing is the hole the review found.
3. **Close account stays `deleteUser()` with no password.** There is no password provider. The existing “Close account?” confirmation stays the only extra click. `session.freshAge` becomes 10 minutes (`600`), stored in `src/lib/config.ts` and passed into Better Auth. After that, Better Auth refuses the delete and the current error copy (sign in again, then retry) is the recovery. Clear data is not given a freshness check. Framing is what covers that button; a 10-minute window on a routine clear would make the control fail for a normal session.
4. **Production requires an `https://` base URL.** When `NODE_ENV` is `production`, `auth.ts` refuses to boot if `BETTER_AUTH_URL` is missing or does not start with `https://`. Development and tests keep `http://localhost`. HSTS is sent only in production, so a dev server does not pin the browser to HTTPS on localhost.
5. **A Wiktapi fetch does not follow redirects and does not buffer an unlimited body.** `redirect: "error"`. A redirect, a `Content-Length` over the cap, or a body that crosses the cap becomes the same 502 as any other bad upstream response, with `Cache-Control: no-store`. The cap is `WIKTAPI_MAX_BODY_BYTES` = 8 MiB. Raise that constant if a real entry exceeds it. Do not remove the check. The cap applies to the server’s Wiktapi fetches only. `fetchWithDeadline` is also used for sync and for the browser’s call to `/api/define`; those callers must keep their current redirect and size behaviour. A sync page of 500 texts can be larger than 8 MiB.
6. **The token bucket still waits at most 5 seconds, measured from the call, and then returns 429.** That wait is not a retry, and this plan does not add one. Callers beyond `WIKTAPI_RATE_BURST` are refused immediately and do not join the queue. The 5 second clock starts when `acquireWiktapiSlot` is called, not when the caller reaches the front. A process-local bucket remains the limit. This plan does not add Redis or a cross-instance counter.
7. **The language list does not spend a define token to serve a list this process already has.** One refresh in flight takes one token. Failed refresh keeps the previous list. `/api/define` and a language refresh share the bucket.
8. **A lookup request is rejected before the bucket when the word or the language cannot be stored.** `word` longer than `MAX_LEMMA_CHARS` (500) or `lang` longer than `MAX_LANGUAGE_CHARS` (32) is HTTP 400. Blank `word` stays 400. Any (`?` or blank) still omits `lang`.
9. **Tombstones are capped at 30,000 per user (`MAX_DELETIONS`).** A new id is still recorded when the user is at the cap: the oldest tombstone for that user is deleted first, under the same kind of per-user advisory lock as the other caps. The newest delete wins. An id whose tombstone was evicted can be inserted again by a delayed create. 30,000 covers a full lookup history, a full context list, and text deletes, with room for ids tombstoned before the server stored the row. Speculative ids stay in the protocol. Refusing them would let a create that arrives late put the row back, which is the bug tombstones exist to stop.
10. **A sync upload asks the database about the ids in that request.** It does not load the user’s tombstone table into memory. `DELETE /api/sync` uses `isValidId` and returns 400 for a missing or overlong id, with no tombstone write and no unhandled constraint error.
11. **OAuth access, refresh, and id tokens are stored as null.** The app never reads them. A `databaseHooks` account create and update clears the three fields, and a migration nulls rows already stored. This plan does not encrypt them. A later feature that needs a provider token can add encryption then.
12. **`GET /api/sync` sets `Cache-Control: private, no-store`.** `POST` and `DELETE` on `/api/sync`, and `DELETE /api/account/data`, set the same header. Successful definition responses stay `public` and cacheable. They are dictionary entries, not the user’s library.

Out of scope: a shared rate limit across serverless isolates, per-IP limiting, a script CSP, Neon IP allow lists, and a second confirmation step on close account. The database should still not be reachable from the open internet. That remains a deploy setting, not a route change.

---

## Phase 1 — Remove the public database check

**Why first.** `GET /api/health/db` is the only unauthenticated handler that opens Postgres, and the failure body can name the host and the role. Leave it up and every later phase ships on an origin that still answers those questions to anyone.

**End state.**

- `src/app/api/health/db/route.ts` is gone. `GET /api/health/db` is a normal 404.
- No other route runs `select 1` for an anonymous caller, and no route returns `error.message` from the `pg` driver.
- Sync and account routes keep using the pool. Their errors stay the limit messages they already return.

**Work.** Delete the route file. Grep for `health/db` and drop the references in `docs/description.md` in this same change (the route table, the Wiktapi proxy section, and the reviewer note). No migration.

**Done when.** A request to `/api/health/db` does not run SQL. A forced database error on `/api/sync` still returns the app’s own message, not a driver string.

**Description.** Remove the route-table row, the paragraph that says failure responses include `error.message`, and the reviewer note that the health route is public. Do not replace them with a new public check.

---

## Phase 2 — Responses that cannot be framed, and private sync

**Why now.** Independent of the proxy and of tombstones. Close account and clear data stay one click inside a menu until the browser is told not to frame the page. The sync body is already uncached only because `headers()` makes the route dynamic; say so on the response before a later edit drops that call.

**End state.**

- `next.config.ts` sends, on every route: `Content-Security-Policy: frame-ancestors 'none'`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`.
- `Strict-Transport-Security` with a long `max-age` and `includeSubDomains` is sent only when `NODE_ENV` is `production`.
- `session.freshAge` is `SESSION_FRESH_AGE_SECONDS` (600) from `src/lib/config.ts`. `deleteUser()` is unchanged in the client. A session older than 10 minutes gets the existing “sign in again” failure. The confirmation dialog stays.
- In production, constructing `auth` throws if `BETTER_AUTH_URL` is unset or is not `https://`. The development default `http://localhost:3000` still boots.
- `GET`, `POST`, and `DELETE /api/sync`, and `DELETE /api/account/data`, set `Cache-Control: private, no-store`. Definition hits keep their public cache. Empty and error define responses keep `no-store`.

**Work.** `next.config.ts`, `src/lib/config.ts`, `src/lib/auth.ts`, `src/app/api/sync/route.ts`, `src/app/api/account/data/route.ts`. No schema change. No change to `AppShell` copy unless a manual pass shows the fresh-session error is not the sentence already shown for a failed close.

**Done when.** A document response includes `frame-ancestors 'none'`. A session older than 10 minutes cannot close the account until the user signs in again; a session newer than that still can. `GET /api/sync` carries `private, no-store`. `next dev` still starts with the localhost URL, and a production boot without an `https://` base URL refuses to start.

**Description.** Auth bullet: `deleteUser` is enabled, and it succeeds only while the session is younger than 10 minutes. Route table: sync and account-data responses are `private, no-store`. A short paragraph under stack or auth for the response headers, including that HSTS is production-only and that `BETTER_AUTH_URL` in production is `https://`. Configuration table: `SESSION_FRESH_AGE_SECONDS`. Reviewer notes do not need a clickjacking essay once the header is stated as behaviour.

---

## Phase 3 — One bounded read from Wiktapi

**Why now.** Phase 4 decides how many callers may wait. Each caller that gets through still parses an upstream body. Cap that body first, or the queue limit ships while one response can still exhaust memory. Redirects are the same fetch.

**End state.**

- `fetchTrimmedWord` and `fetchLanguageOptions` pass `redirect: "error"` and read the body with a hard stop at `WIKTAPI_MAX_BODY_BYTES` (8 MiB). `Content-Length` already over the cap skips the read. The reader is cancelled once the cap is crossed. The buffered bytes are then parsed as JSON and trimmed as now.
- A redirect, an oversized body, a timeout, and a malformed JSON body each become a `WiktapiError` the routes already map: timeout 504, everything else here 502, all with `Cache-Control: no-store`. The handler does not follow the `Location`.
- `GET /api/define` returns 400, and does not take a token, when `word` is empty or longer than `MAX_LEMMA_CHARS`, or when `lang` is set, is not Any, and is longer than `MAX_LANGUAGE_CHARS`.
- `fetchWithDeadline`’s other callers (sync upload, sync page, account-data delete, the browser’s define fetch) do not gain this cap or this redirect mode.

**Work.** `src/lib/config.ts`, a small reader used by `src/lib/wiktapi/fetchWord.ts` and `src/lib/wiktapi/fetchLanguages.ts`, `src/app/api/define/route.ts`. Extend `fetchWithDeadline` only if the new options are explicit arguments the Wiktapi callers opt into. Update `fetchWithDeadline.test.ts` so the existing “one attempt” test still describes the shared helper, and add tests for the cap and the redirect on the Wiktapi path.

**Done when.** A test double that redirects, and one that sends more than 8 MiB, both reject once and do not return a trimmed entry. A word of 501 characters is 400 and does not call `fetch`. A normal entry under the cap is unchanged. A sync page larger than 8 MiB still downloads.

**Description.** Rewrite the Wiktapi proxy paragraphs that describe the fetch: no redirects, 8 MiB cap, 400 on an overlong word or language. Add `WIKTAPI_MAX_BODY_BYTES` to the configuration table. The reviewer note that a hostile upstream can put arbitrary strings on screen stays true, and gains the byte cap.

---

## Phase 4 — The token bucket refuses a crowd

**Why now.** The body cap from Phase 3 is in place, so a caller who is admitted cannot stream forever. The remaining hole is the chain: the 5 second deadline starts at the front, and every connection waits its turn there.

**End state.**

- `acquireWiktapiSlot` counts callers already waiting or inside `takeToken`. If that count is at `WIKTAPI_RATE_BURST`, the new call throws the existing 429 `WiktapiError` and does not append to the chain.
- A caller who is admitted starts a 5 second deadline immediately. `takeToken` uses that deadline. Time spent behind earlier callers counts. The call returns a token or 429 within `WIKTAPI_RATE_WAIT_MS` of the attempt. It does not schedule another attempt.
- The sustained rate and the burst size stay 30 per minute and 8. The bucket is still process-local. Several instances still each have a bucket. Say that in the description; do not paper over it with a limiter this app has no shared store for.
- The language list is remembered in the process for the same day the route already advertises (`s-maxage=86400`). A hit does not take a token. A miss or an expiry starts one refresh. Further callers during that refresh wait on that one refresh, or receive the previous list if a refresh is already running and a previous list exists. The refresh takes one token. A failed refresh with no previous list still surfaces the Wiktapi error.
- `/api/define` takes a token only after the Phase 3 length checks.

**Work.** `src/lib/wiktapi/rateLimit.ts`, `src/lib/wiktapi/fetchLanguages.ts`. Extract the admit-or-refuse decision so a test can run it without sleeping for real refill times. Keep the wait function, and test it with an injected clock or an injected `sleep`.

**Done when.** The ninth overlapping call is rejected without waiting for the first eight to finish. An admitted call that cannot get a token fails at 5 seconds from its own start, including time already spent queued. Two overlapping language-list misses cause one upstream fetch. A cached language list does not change the token count. A define request still waits up to 5 seconds when it is alone and the bucket is empty, then 429, and the lookup UI does not call again until the user retries.

**Description.** Replace the proxy sentences that say callers share a chain and wait up to 5 seconds with no bound on how many are waiting. State the queue depth, that the clock starts at the call, that the language list is served from this process without a token, and that each isolate still has its own bucket. Leave the correctness plan’s rule intact: the wait is not a retry loop. Configuration table: no new rate numbers unless the queue depth is given its own name, in which case it equals `WIKTAPI_RATE_BURST`.

---

## Phase 5 — Tombstones have a cap, and a push reads only its own ids

**Why now.** Phases 1–4 close the unauthenticated holes. Tombstones are reachable only with a session, and the write path is the one the correctness work already settled. Change it after that protocol is standing: the cap must keep the newest delete, and the push must still see a tombstone written earlier in the same request.

**End state.**

- `MAX_DELETIONS` is 30,000 in `src/lib/config.ts`. A `BEFORE INSERT` trigger on `deletions`, migration after `drizzle/0006_row_caps.sql`, takes a per-user advisory lock (its own lock class, not 1, 2, or 3). If this `(user_id, kind, id)` is new and the user already has 30,000 tombstones, it deletes the oldest `deleted_at` (tie-break on `kind`, then `id`) until one slot is free, then the insert proceeds. An id that already exists skips the eviction, matching `ON CONFLICT DO NOTHING`.
- `POST /api/sync` still accepts up to `SYNC_BATCH` deletions, still deletes the live row, and still inserts the tombstone. After that, it loads tombstones only for the user and the ids in this request (the deletes just written, plus the texts, lookups, contexts, title updates, and lookup updates in the body). The suppress check uses that set. Behaviour for an id that is in the request matches today’s full-table load.
- `DELETE /api/sync` returns 400 when `id` is missing or fails `isValidId`, and when `kind` is not `text` or `lookup`. It does not delete and does not insert in those cases. A valid id still deletes the live row for this user and writes the tombstone, including when that eviction drops the user’s oldest tombstone.
- The client is unchanged. A tombstone the server stored, including one that caused an older id to be forgotten, syncs as it does now. The app does not need a new rejection code for the cap, because the insert succeeds by eviction rather than by refusing the delete.

**Work.** `src/lib/config.ts`, a new SQL migration and the matching trigger in `src/lib/server/schema/app.ts` if the schema file is how later migrations are generated, `src/app/api/sync/route.ts`. Follow the existing quota-trigger style in `drizzle/0006_row_caps.sql`. A Postgres test, skipped without `DATABASE_URL_UNPOOLED`, like `quotaLock.test.ts`: the 30,001st distinct id is stored, and the oldest id is gone.

**Done when.** Inserting 30,001 tombstones for one user leaves 30,000 rows, the newest id present, and the oldest id absent. A second user’s tombstones are untouched. A push whose body mentions three ids does not select the rest of the table (the query’s predicate is the user and those ids). `DELETE /api/sync?id=` with 65 characters returns 400 and leaves the table unchanged. A delete of a live row at the cap still removes that row and records the tombstone.

**Description.** Configuration table: `MAX_DELETIONS`. Data model and sync rules: tombstones are kept up to 30,000 per user; past that the oldest is dropped so the new delete fits; an evicted id can be created again. Reviewer note that currently says tombstones are kept: add the cap and the eviction. The route table line for `DELETE /api/sync` can mention that a bad id is 400.

---

## Phase 6 — Do not keep OAuth tokens

**Why last.** Nothing above depends on the `account` row. A hook that throws on sign-in is harder to undo than a header, so it waits until the other phases have landed. Clear data must keep leaving the auth user in place; this phase only blanks tokens.

**End state.**

- Better Auth `databaseHooks` on account create and update store `null` for the access token, the refresh token, and the id token. Sign-in, session, and `deleteUser` still work. The app still does not read those columns.
- A migration sets the three columns to null on existing rows. New sign-ins do not fill them again.
- Session `ip_address` and `user_agent` stay. They are not provider credentials. This plan does not stop Better Auth from writing them.

**Work.** `src/lib/auth.ts`, a SQL migration that nulls `account.access_token`, `account.refresh_token`, and `account.id_token`. Confirm against the installed Better Auth hook types that create and update both see the write. No change to GitHub or Google scopes.

**Done when.** After a sign-in, the new `account` row has null tokens. A row that had tokens before the migration is null. `getSession` still returns the user. Close account still deletes the user. A test can cover the hook mapper if the nulling is a pure function; the migration itself is checked by reading the SQL.

**Description.** Replace the reviewer note that OAuth provider tokens sit in Postgres. Say the columns exist because they are part of Better Auth’s table, and this app stores null there. Closing the account still cascades the row. Clear data still does not delete it.

---

## What to update in `docs/description.md`, by section

| Section | Phases |
| --- | --- |
| Route table, health-check sentences, reviewer note on `/api/health/db` | 1 |
| Auth (`deleteUser`, fresh session), response headers, `BETTER_AUTH_URL`, configuration table | 2 |
| Sync route cache behaviour | 2 |
| Wiktapi proxy, configuration table (`WIKTAPI_MAX_BODY_BYTES`, queue) | 3, 4 |
| Data model and sync rules for tombstones, `DELETE /api/sync` | 5 |
| Reviewer note on OAuth tokens | 6 |

If a phase’s behaviour turns out different from this plan, change this plan and the description together before merging, so the review does not become a third source of truth.

## Tests

Vitest is installed (`npm test` runs `vitest run`). Follow the correctness plan: write the pure function first, and treat a red test as the start of that phase. Do not render `AppShell` to prove a header, and do not add a browser suite per phase.

| Phase | Write first | Leave to a manual pass |
| --- | --- | --- |
| 1. Health route | None. The route file is deleted. Grep is the check. | Request `/api/health/db` against a running server if one is up. |
| 2. Headers and private sync | A function that returns the header list for development and for production. Fresh age is the constant `600`. | Sign in, wait out the fresh window, and confirm close account asks for a new sign-in. Dev server still boots. |
| 3. Bounded Wiktapi read | Redirect rejects once. A body over 8 MiB rejects once and does not parse. A word over 500 characters is refused before a fetch. The shared deadline helper still rejects a fetch that never responds, once. | One real lookup of a short word, and one lookup with no language filter. |
| 4. Token bucket | The ninth overlapping acquire fails without being queued. An admitted acquire’s deadline includes time already waited. Language-list refresh is single-flight and a hit takes no token. | Look up a word while the bucket is empty and see one 429, then a successful retry. |
| 5. Tombstone cap | Eviction: 30,001 inserts leave the newest and drop the oldest, for that user only. Id selection for a push is the ids in the request. `isValidId` rejects the overlong `DELETE` before a write. The advisory lock needs a real Postgres test if one is available. | Delete a text on an account that is not near the cap and confirm a second device drops it. |
| 6. OAuth tokens | The mapper returns null for the three token fields and leaves the rest of the account row. | Sign in with GitHub or Google and confirm the session works. |
