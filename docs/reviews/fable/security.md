# Security review (fresh, independent)

Date: 2026-11-25. Scope: whole project at the current working tree.
Reviewed without reading the earlier reviews in `docs/reviews/{security,correctness,style,react}/`.

Surface examined: all API routes (`/api/sync`, `/api/account/data`, `/api/define`,
`/api/languages`, `/api/auth/[...all]`), the Better Auth configuration, session
handling, the Drizzle schema and SQL triggers, input validation and limits, the
Wiktapi proxy stack, client storage, secrets handling, and response headers.

## Summary

No high-severity vulnerability found. Authorization is consistently enforced:
every database query in every route is scoped to the session user id, and all SQL
goes through Drizzle's parameterized builder (no string-built SQL anywhere in app
code). No XSS sinks exist (`dangerouslySetInnerHTML` / `innerHTML` are absent;
all upstream Wiktionary data is rendered as React text nodes). The findings below
are medium and lower: missing inbound rate limiting, CSRF defense resting on a
single mechanism, and several defense-in-depth gaps.

## Findings

### S1. No inbound rate limiting on authenticated or public API routes — Medium

`/api/sync` POST (`src/app/api/sync/route.ts:256`) accepts up to 500 rows per
kind per request and processes them with sequential per-row queries — an insert
plus one or two follow-up selects per row (e.g. lines 460–499 for texts,
534–575 for lookups, 646–708 for contexts). A single authenticated client can
issue these requests in a tight loop; each one can cost thousands of Postgres
round-trips on Neon. `/api/define` and `/api/languages` are unauthenticated;
their only brake is the *outbound* courtesy limiter
(`src/lib/wiktapi/rateLimit.ts`), which is per-isolate and shared across all
visitors — one scraper exhausts the token bucket and every legitimate user gets
429s, and under many isolates the effective outbound rate to Wiktapi multiplies
past the intended 30/min (the per-isolate scope is documented in the code, but
it cuts both ways).

Recommendation: add platform-level rate limits (Vercel Firewall rules on
`/api/define` and `/api/sync`, as already noted in the project backlog), or a
small per-user token bucket keyed in Postgres/KV for `/api/sync`.

### S2. CSRF protection on custom mutating routes rests solely on the cookie's SameSite attribute — Low

`/api/sync` POST/DELETE and `/api/account/data` DELETE authenticate purely via
the Better Auth session cookie (`src/lib/server/session.ts`) and perform no
Origin/Referer check and use no CSRF token. Note that `request.json()` parses
the body regardless of `Content-Type`, so the "JSON content type forces a CORS
preflight" assumption does not apply; a cross-site `text/plain` form post can
carry a JSON-shaped body. Today this is mitigated because Better Auth issues the
session cookie with `SameSite=Lax` by default, which withholds it on cross-site
POSTs. That is a single line of defense, and it silently disappears if anyone
ever sets the cookie to `SameSite=None` (e.g. for an embedded context).

Recommendation: reject requests on these routes whose `Origin` header is present
and not the app's own origin. Three lines of defense-in-depth.

### S3. `/api/account/data` DELETE requires no session freshness — Low

Closing the account goes through Better Auth's `deleteUser`, which (with
`session.freshAge = 600`, `src/lib/auth.ts:38-40`) demands a recent sign-in.
But "clear account data" (`src/app/api/account/data/route.ts:14`) — which
irreversibly destroys all texts, lookups, contexts, preferences, and tombstones
— accepts any valid session cookie, however old. A stolen long-lived cookie can
wipe the account's data even though it could not close the account.

Recommendation: apply the same freshness check as `deleteUser`, or at least
document the asymmetry as a deliberate choice.

### S4. No Content-Security-Policy beyond `frame-ancestors`; no Permissions-Policy — Low

`src/lib/securityHeaders.ts` sets a good baseline (`frame-ancestors 'none'`,
`X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy: no-referrer`, HSTS in
production). There is no `script-src`/`default-src` CSP and no
`Permissions-Policy`. The app currently has no XSS sinks, so this is purely
defense-in-depth, but a full CSP would contain any future injection bug,
including one introduced by a dependency.

### S5. Auth-endpoint rate limiting is in-memory and per-isolate on Vercel — Low

Better Auth's built-in rate limiter (enabled by default in production) stores
counters in process memory. On serverless, each isolate has its own counters, so
the effective limit on `/api/auth/*` is roughly `limit × concurrent isolates`,
and brute-force pressure on the OAuth callback/sign-in endpoints is only weakly
constrained. Low impact here because the app is OAuth-only (no password
endpoint), but worth knowing.

### S6. `withVerifyFullSsl` leaves `sslmode=disable`/`allow` untouched — Informational

`src/lib/server/ssl.ts:6-15` upgrades `require`, `prefer`, `verify-ca`, and a
missing `sslmode` to `verify-full`, but passes `disable` and `allow` through. A
misconfigured connection string could silently run without TLS. Trivial to
close: treat anything other than `verify-full` as an error, or upgrade those two
as well.

### S7. `lookups.chain` has no database-level constraint — Informational

Every other text column carries a `char_length` CHECK in
`src/lib/server/schema/app.ts`, but the `chain` text array (line 148) is bounded
only in application code (`clampLookupChain`, `src/lib/lookup/chain.ts`: max 12
elements × 500 chars). Both server write paths do clamp it (insert at
`src/app/api/sync/route.ts:546-549`, update at :585), so this is consistent
today — but a future write path could bypass it. A CHECK on
`cardinality(chain)` and element length would match the rest of the schema's
belt-and-braces style.

### S8. "Clear account data" leaves full copies on other signed-in devices — Informational (privacy)

`/api/account/data` DELETE also wipes the `deletions` table, so other devices
that hold a synced copy are never told anything was removed; their local
IndexedDB keeps everything (pull only adds rows; absence is not a delete, per
`src/lib/sync/paging.ts:57-62`). The confirmation message ("Cleared account data
from this browser and the server", `src/components/app/useAccount.ts:227`) is
accurate but a user may reasonably believe the data is gone everywhere. Worth a
sentence in the confirm dialog.

### S9. Tombstone eviction can resurrect the user's own deleted rows — Informational

The deletions cap (30,000, `drizzle/0007_deletion_cap.sql`) evicts the oldest
tombstone to admit a new one. A client holding an unsynced create for an evicted
id can then reinsert a row the user deleted long ago. Strictly per-user
(tombstones are keyed by `user_id`), so this is a data-hygiene bound, not an
authorization issue. The trade-off is documented in `src/lib/config.ts:98-102`.

## Verified sound (positives)

- **Authorization**: every select/insert/update/delete in `/api/sync` and
  `/api/account/data` filters on `eq(table.userId, userId)`; ids are composite
  primary keys `(user_id, id)`, so cross-user id collisions are harmless.
- **Injection**: all SQL is parameterized via Drizzle; the only `sql.raw` usage
  embeds compile-time numeric constants into CHECK constraints
  (`src/lib/server/schema/app.ts:27-29`).
- **SSRF**: the Wiktapi base URL comes only from `WIKTAPI_BASE_URL`; the word is
  path-encoded with `encodeURIComponent` and redirects are refused
  (`redirect: "error"`, `src/lib/wiktapi/fetchWord.ts:34-45`).
- **Resource limits on upstream reads**: response bodies are size-capped before
  parsing (`readCappedJson`, 8 MB) and time-capped (`fetchWithDeadline`).
- **Secrets**: `.gitignore` covers `.env*`; no env file is tracked; production
  requires an `https` `BETTER_AUTH_URL` (`src/lib/authUrl.ts`). OAuth
  provider tokens are nulled before they ever reach the database
  (`src/lib/authTokens.ts`, wired as before-hooks in `src/lib/auth.ts:41-50`,
  plus migration `0008_null_oauth_tokens.sql` for existing rows).
- **Server-side enforcement of limits**: client-side clamps are mirrored by
  Postgres CHECK constraints and by quota/cap triggers using per-user advisory
  locks (`drizzle/0003`, `0006`, `0007`), so a hostile client cannot bypass the
  20 MB text quota or the 10k row caps. The two trigger tests run against the
  live database and pass.
- **Caching**: `/api/sync` responses are `private, no-store`; `/api/define`
  caches only successful (200) responses publicly; misses and errors are
  `no-store`.
- **XSS**: no HTML injection sinks; upstream Wiktionary strings are rendered as
  text through React.
