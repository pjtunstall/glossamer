# Security progress

Living note of what has landed from `docs/reviews/security-plan.md`. The issues list stays as written. `docs/description.md` is the description of the running app.

## Phase 1 — Remove the public database check

Landed.

`src/app/api/health/db/route.ts` is deleted. Nothing in `src` called it. There is no replacement route and no shared secret.

`docs/description.md` route table, the Wiktapi proxy section, and the reviewer note no longer describe that URL.

Left on purpose: database reachability is still a property of migrations and of signed-in sync. Neon not being on the public internet stays a deploy setting.

Tests: none. The route file is gone.

## Phase 2 — Framing, a short fresh window, and private sync responses

Landed.

Every response sends `Content-Security-Policy: frame-ancestors 'none'`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, and `Referrer-Policy: no-referrer` (`src/lib/securityHeaders.ts`, `next.config.ts`). HSTS (`max-age=63072000; includeSubDomains`) is added only when `NODE_ENV` is `production`. There is no script CSP.

`session.freshAge` is `SESSION_FRESH_AGE_SECONDS` (600). Close account is still `deleteUser()` with no password, and the existing confirmation is unchanged. Clear data has no freshness check. In production, `assertProductionAuthUrl` throws unless `BETTER_AUTH_URL` starts with `https://`. Development and tests still allow `http://localhost`.

`GET`, `POST`, and `DELETE /api/sync`, and `DELETE /api/account/data`, set `Cache-Control: private, no-store`. Successful define responses stay public.

`docs/description.md` auth bullet, route table, the headers paragraph, the configuration table, and the close-account paragraph match this.

Left on purpose: a script CSP, a second confirmation on close account, and a freshness check on Clear data.

Tests: `src/lib/securityHeaders.test.ts` and `src/lib/authUrl.test.ts`. A fresh-session close account and a production boot were not exercised.

## Phase 3 — A Wiktapi response has a bound

Landed.

Word and language fetches use `redirect: "error"`. A `Content-Length` over `WIKTAPI_MAX_BODY_BYTES` (8 MiB) is refused before the body is read. A stream that crosses the cap is cancelled and is not parsed. Redirect, oversize, timeout, and malformed JSON become `WiktapiError`: timeout is 504, the others are 502, and the define and languages routes send `Cache-Control: no-store`. The cap is not on `fetchWithDeadline`. Sync downloads are unchanged.

`/api/define` returns 400 before taking a token when the word is empty, the word is longer than 500 code points, or `lang` is set, is not Any, and is longer than 32 code points. Blank and `?` still omit `lang`.

`docs/description.md` lookup paragraph, Wiktapi proxy section, configuration table, and the reviewer note on hostile upstream strings match this.

Left on purpose: the token-bucket queue bound is Phase 4. The 8 MiB cap is only the buffer limit. Trimmed strings inside a body under that cap are unchanged.

Tests: `src/lib/wiktapi/readBody.test.ts`, `src/lib/wiktapi/fetchWord.test.ts`, `src/lib/wiktapi/defineQuery.test.ts`. `src/lib/net/fetchWithDeadline.test.ts` still rejects a fetch that never responds, once. A live short lookup and an Any lookup were checked against the dev server when it was up; see the note at the end.

## Phase 4 — The queue is as deep as the burst

Landed.

`createWiktapiLimiter` admits at most `WIKTAPI_RATE_BURST` callers. The next caller is 429 and does not join the chain. The 5 second deadline is taken when `acquire` is called. An admitted caller that reaches the front with that deadline already passed returns 429 without starting a new wait. The wait is still not a retry. The bucket stays process-local.

`fetchLanguageOptions` serves a list younger than `LANGUAGE_LIST_TTL_MS` without taking a token. One refresh runs at a time and takes one token from the same bucket as define. A failed refresh returns the previous list. With no previous list, the error is returned.

`docs/description.md` Wiktapi proxy section, the language-list call graph, the configuration table, and the public-proxy reviewer note match this.

Left on purpose: no Redis, no cross-instance counter, and no per-IP limit. Each isolate still has its own bucket.

Tests: `src/lib/wiktapi/rateLimit.test.ts` and `src/lib/wiktapi/languageCache.test.ts`.

## Phase 5 — Tombstones have a cap, and a push asks about its own ids

Landed.

`drizzle/0007_deletion_cap.sql` adds a before-insert trigger on `deletions`. Lock class is 4. An id that already exists does not evict another row. A new id at 30,000 deletes the oldest (`deleted_at`, then kind, then id) until one slot is free, then the insert proceeds. The newest delete wins. An evicted id can be inserted again. The client is unchanged, and there is no new rejection code.

`POST /api/sync` selects tombstones only for the valid ids in that request (deletions, texts, lookups, contexts, title updates, and lookup updates, each sliced to `SYNC_BATCH`), after the deletion inserts. An empty id list does not query. `DELETE /api/sync` uses `syncDeleteRequest`: a missing or overlong id is 400 with no write, and a kind other than text or lookup is 400.

`docs/description.md` configuration table, the quota paragraph, sync insert rules, and the history-cap reviewer note match this.

Left on purpose: speculative tombstones stay in the protocol. Refusing them would let a late create put the row back.

Tests: `src/lib/sync/protocol.test.ts` (the push id set, and a 65-character delete id). `src/lib/server/deletionCap.test.ts` runs when `DATABASE_URL_UNPOOLED` is set: 30,001 inserts on a temporary user leave the newest, drop the oldest, leave another user’s row, and a repeat of an existing id does not evict. The transaction rolls back.

## Phase 6 — Provider tokens are stored as null

Landed.

`withoutOAuthTokens` sets `accessToken`, `refreshToken`, and `idToken` to null and leaves the rest of the account row. Better Auth account create and update hooks return that row. `drizzle/0008_null_oauth_tokens.sql` nulls the three columns on rows already stored. Tokens are not encrypted. OAuth scopes are unchanged. Session `ip_address` and `user_agent` are still written. Clear data still does not delete the auth user.

`docs/description.md` data-model paragraph and the reviewer note match this.

Left on purpose: a later feature that needs a provider token can add encryption then. A live OAuth sign-in was not required for this phase.

Tests: `src/lib/authTokens.test.ts`.

## Checked against a running server

The dev server already on port 3000 picked up these changes. Development responses include `frame-ancestors 'none'`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, and `Referrer-Policy: no-referrer`, and they do not send HSTS.

`GET /api/health/db` is 404. `GET /api/sync` and `DELETE /api/account/data` without a session are 401 with `Cache-Control: private, no-store`. `GET /api/define?word=` with an empty word is 400 and the existing “word is required” message. A 501-character word is 400 with `no-store`. `word=cat&lang=en` is 200, publicly cached, with entries. `word=cat&lang=?` is 200 with entries from more than one language. `GET /api/languages` is 200, including a second request.

The reader loaded in the browser on an existing signed-in session and showed saved texts and history. A fresh-session close account, a production boot, and a live OAuth sign-in were not exercised. A word click was not used, so this check did not write a new history row.
