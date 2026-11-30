# Security review

Reviewed the app as it runs: route handlers, Better Auth, Drizzle queries, the Wiktapi proxy, browser storage, and the installed `next@16.4.6` and `better-auth@1.7.25`. This is a code review of those paths. It is not a penetration test, and it did not run the app against a live database.

Nothing here is a cross-user read or write. Session checks are on every mutating account route, queries include the session user id, and dictionary text is rendered as React text. The problems that are real are an open health check, an unauthenticated proxy with no caller limit, missing framing headers around account deletion, and an uncapped tombstone table.

## Findings

| Severity | Location | Issue |
| --- | --- | --- |
| Medium | `src/app/api/health/db/route.ts` | Unauthenticated health check returns the driver error and uses a pooled connection |
| Medium | `src/app/api/define/route.ts`, `src/lib/wiktapi/rateLimit.ts` | Public proxy; the rate limit is one shared in-process queue |
| Medium | `next.config.ts`, `src/lib/auth.ts` | No framing headers; closing an account needs no password for 24 hours after sign-in |
| Medium | `src/app/api/sync/route.ts` | Tombstones have no cap, and every upload loads all of them |
| Low | `src/lib/server/schema/auth.ts` | GitHub and Google tokens are stored in plaintext and never read |
| Low | `src/lib/wiktapi/fetchWord.ts`, `src/lib/net/fetchWithDeadline.ts` | Upstream fetch follows redirects and has no body size cap |
| Low | `src/app/api/sync/route.ts` | The library download does not set `Cache-Control` itself |

### 1. The database health check is public and returns the driver error

`GET /api/health/db` has no session check. On failure it sends `error.message` from the `pg` driver back to the caller:

```14:19:src/app/api/health/db/route.ts
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Database health check failed.";
    return NextResponse.json({ ok: false, error: message }, { status: 503 });
  }
```

Connection failures from this driver commonly include the database host and the role name (`getaddrinfo ENOTFOUND …`, `password authentication failed for user "…"`). That is enough to aim a later attack at Neon directly. The password is not in the message.

Every call also checks out a pooled connection (`pg` `Pool` default max is 10). There is no rate limit. A client that opens more health checks than the pool can hold stalls sync and account routes that need the same pool.

The route is a smoke test. It should not be reachable without a deploy-time secret or network restriction, and the failure body should be a fixed string.

NOTE: The health route is gone. Keeping the database off the public internet stays a deploy setting. See [The database stays off the public internet](../../reviews.md#the-database-stays-off-the-public-internet).

### 2. Anyone can spend the Wiktapi budget, and the limiter queues without a bound

`GET /api/define` and `GET /api/languages` require no session. Both call `acquireWiktapiSlot()` before they fetch. The slot is one process-wide token bucket: 30 tokens a minute, burst 8, and each caller waits up to 5 seconds (`src/lib/config.ts`). The file already says each serverless instance has its own bucket.

The wait is a single promise chain. A caller does not start its 5 second deadline until every earlier caller has finished `takeToken()`:

```59:66:src/lib/wiktapi/rateLimit.ts
export function acquireWiktapiSlot(): Promise<void> {
  const run = chain.then(takeToken, takeToken);
  chain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}
```

A few hundred concurrent requests to `/api/define` keep that many HTTP handlers open until they each reach the front of the chain. When the bucket is empty, each of those then waits up to 5 seconds and returns 429. Lookups from the app wait in the same queue, including `/api/languages`, which takes a token even when Next is about to serve the language list from its data cache (`next: { revalidate: 86_400 }` in `fetchLanguages`).

On one Node process this is a straightforward way to stall dictionary lookups. On several instances the per-process bucket does not add up to a global cap, so the hosted Wiktapi quota can be burned from many instances at once.

`word` and `lang` are bounded in practice by the HTTP request line, and `word` is passed through `encodeURIComponent` into a single path segment under `WIKTAPI_BASE_URL`. That is not an open redirect or an SSRF to a host the caller chooses. The missing piece is a per-caller limit (and a short queue that rejects instead of waiting) in front of the shared bucket.

NOTE: These limits stay per isolate. See [Rate limits are per isolate](../../reviews.md#rate-limits-are-per-isolate).

### 3. The page can be framed, and a fresh session can close the account

`next.config.ts` sets no `headers()`. There is no `Content-Security-Policy` (`frame-ancestors`), no `X-Frame-Options`, no `Referrer-Policy`, no `X-Content-Type-Options`, and no `Strict-Transport-Security` from the app. A host such as Vercel may add HSTS; the app itself does not.

`user.deleteUser` is enabled, and the close-account button calls `deleteUser()` with no password (`src/components/AppShell.tsx`). Better Auth then allows the delete when the session is still “fresh”. This app does not set `session.freshAge`, so the installed default applies: 86400 seconds (`node_modules/better-auth/dist/context/create-context.mjs`). For 24 hours after sign-in, a click on that button deletes the user. Postgres cascades preferences, texts, lookups, contexts, and tombstones.

There is no HTML injection sink in the app (see below), so a frame is the practical way to get that click. The control sits in a menu, which makes a single transparent click harder and a two-step clickjack still plausible. `Clear data` is the same shape of destructive click (`DELETE /api/account/data`) and does not depend on session freshness.

`frame-ancestors 'none'` (or `SAMEORIGIN` if a frame is ever required) closes this. A fresh-session window measured in minutes, or a second confirmation that is not a single click, would shrink it further.

### 4. Tombstones grow without a limit, and every upload reads them all

Texts stop at about 20 MB, lookups at 10,000 rows, contexts at 10,000. `deletions` has a length check on `id` and a check on `kind`, and no row cap.

`POST /api/sync` accepts up to `SYNC_BATCH` (500) deletions per request, inserts any id that passes `isValidId`, and does not require the row to exist:

```352:371:src/app/api/sync/route.ts
  for (const item of (body.deletions ?? []).slice(0, SYNC_BATCH)) {
    const kind = item?.kind;
    const id = typeof item?.id === "string" ? item.id : "";
    if ((kind !== "text" && kind !== "lookup" && kind !== "context") || !isValidId(id)) {
      continue;
    }
    // ...
    await db
      .insert(deletions)
      .values({ userId, kind, id, deletedAt: when })
      .onConflictDoNothing();
```

After that, the same request loads every tombstone for the user into memory, with no `limit`:

```374:377:src/app/api/sync/route.ts
  const tombstoneRows = await db
    .select({ kind: deletions.kind, id: deletions.id })
    .from(deletions)
    .where(eq(deletions.userId, userId));
```

A signed-in client can repeat this. Each request adds up to 500 new ids and then reads the whole set back. The table and the connection pool are shared with every other user. Pull pages those rows out to other devices as well, so one noisy client also makes every later sync heavier.

`DELETE /api/sync` writes a tombstone too, and it does not run `isValidId` first. An id longer than 64 characters fails the `deletions_id_len` check and the handler has no `try/catch`, so the request becomes an unhandled 500. The delete of `texts` or `lookups` runs before that insert and is still scoped by `user_id`.

Give `deletions` the same kind of per-user cap as lookups, and select tombstones for the ids in the current batch rather than the user’s entire history.

NOTE: Tombstones are capped. Past the cap, the oldest is dropped and that id can be created again. See [The tombstone cap drops the oldest](../../reviews.md#the-tombstone-cap-drops-the-oldest).

### 5. OAuth access tokens are kept in plaintext

The Better Auth `account` table stores `access_token`, `refresh_token`, and `id_token` as plain `text` columns (`src/lib/server/schema/auth.ts`). No application code reads them. GitHub is requested with the default `read:user` and `user:email` scopes; those tokens do not expire until the user or the OAuth app revokes them. Google is requested with `openid`, `email`, and `profile`.

A database read (backup, leaked `DATABASE_URL`, compromised role) therefore yields long-lived GitHub tokens that can read the user’s profile and email addresses. Disk encryption at Neon does not change that: anyone who can query the table can use the tokens.

Drop the tokens in a database hook after the session is created, or turn on Better Auth’s OAuth-token encryption if the tokens ever become necessary. They are not necessary for this app.

### 6. The Wiktapi fetch follows redirects and buffers the whole body

`fetchWithDeadline` forwards to `fetch` with a timeout and no `redirect` mode. The platform default is to follow redirects. `fetchTrimmedWord` and `fetchLanguageOptions` then call `upstream.json()` on whatever body comes back, with no maximum size. `trimWordResponse` keeps every gloss, example, form, and link string it understands.

The caller cannot choose the host: the base URL is `WIKTAPI_BASE_URL`, and the word is one encoded path segment. A redirect from that host is still fetched from the server’s network, and a very large JSON body is parsed in full before it is trimmed. Set `redirect: "error"` (or `"manual"`) and refuse responses over a fixed byte limit before parsing.

### 7. The sync download does not mark itself uncacheable

`GET /api/sync` returns that user’s preferences, texts, lookups, contexts, and tombstones, and it sets no `Cache-Control`. It stays uncached with the current Next.js behaviour because `getSessionUserId()` reads request headers, which forces a dynamic route (`private, no-cache, no-store` from Next when revalidation is 0). `GET /api/auth` session responses from Better Auth set `no-store` themselves. The sync handler does not.

The body is the user’s library. The handler should set `Cache-Control: private, no-store` so that property does not depend on the framework noticing the `headers()` call. `POST` and `DELETE` are not cached.

## What holds

**Authorization on account data.** `POST`, `GET`, and `DELETE /api/sync`, and `DELETE /api/account/data`, return 401 when `getSessionUserId()` is null. Inserts set `userId` from that session. Updates and deletes include `eq(*.userId, userId)`. A client-supplied id is only a key inside that user’s rows. Import ids are length-checked and then stored as that user’s rows.

**SQL.** App queries go through Drizzle parameters. The only `sql.raw` in the schema is `lim()`, which stringifies numeric constants from `src/lib/config.ts` into `CHECK` constraints. Those constants are not request data. Keep it that way: a request value passed through `lim()` would be injected SQL.

**Cookies and CSRF.** Installed Better Auth sets the session cookie `HttpOnly`, `SameSite=Lax`, and `Secure` when `BETTER_AUTH_URL` is `https://` (or when `useSecureCookies` is inferred from production and the base URL is not an explicit `http://`). Auth mutations run an origin check against the base URL. App routes do not repeat that check. With `SameSite=Lax`, a cross-site form or `fetch` does not attach the cookie, and there is no `Access-Control-Allow-Origin` on these routes, so a browser on another site cannot read `GET /api/sync`. A future switch to `SameSite=None` would remove that protection from the app routes, because they do not check `Origin` themselves.

`callbackURL: "/"` is what the sign-in buttons send. Better Auth rejects a callback URL that is not a trusted origin or a safe relative path. The OAuth callback redirect uses the URL stored in state at the start of that flow.

**Account linking.** `trustedProviders` is unset, so the installed default is an empty list. Linking onto an existing user requires the provider email to be verified and the local user to be verified (`requireLocalEmailVerified` defaults to true). GitHub’s provider sets `emailVerified` from the verified flag on `/user/emails`, not from a non-empty string. Google’s provider verifies the ID token. The November 2026 advisory about treating the string `"false"` as verified (GHSA-9hm7-xhfp-cx58) is fixed in 1.7.16; this install is 1.7.25. This app does not register the Expo, phone, email-OTP, admin, organization, or Stripe plugins those other November advisories require.

**XSS.** Dictionary fields, titles, user names, and emails are React text. There is no `dangerouslySetInnerHTML`. External links in the reader are fixed `https://` URLs with `rel="noreferrer"`. The export download is a `blob:` URL created by the page. OAuth client secrets are read only in server modules; the page receives two booleans from `getConfiguredOAuthProviders()`.

**Quotas that do exist.** Per-text length, the texts quota, and the lookup and context caps are enforced again in Postgres with per-user advisory locks. Re-inserting an id that already exists skips the quota on purpose and uses `ON CONFLICT DO NOTHING`, so it does not overwrite another user’s row or replace the stored body.

**Transport to Neon.** `withVerifyFullSsl` rewrites `sslmode=require` / `prefer` / `verify-ca`, and a missing mode, to `verify-full`.

**Secrets in the tree.** `.env*` is gitignored. No env file is tracked. `BETTER_AUTH_SECRET` is required by the installed library; a missing secret throws, and the built-in default secret throws in production.

**Next.js advisories.** `next@16.4.6` is past the November 2026 fixes (16.4.5), including the Cache Components cross-user cache issues. This app does not use `use cache` or the image optimizer. `cacheComponents: true` does not by itself cache `GET /api/sync`, because that handler reads headers.

**Dependency notes that do not apply here.** The app does not enable the session cookie cache, so the “revoked session still valid via cookie cache” advisory’s condition is absent. Email/password is not configured.

## Deployment checks

These are not bugs in the handlers. They decide whether the controls above stay true in production.

- `BETTER_AUTH_URL` must be the real `https://` origin. An explicit `http://` base URL forces `Secure` off even when `NODE_ENV` is production, and the session cookie would then be sent on plain HTTP.
- `BETTER_AUTH_SECRET` should be a random value of at least 32 characters. The library warns below that length and does not refuse to boot.
- The Neon role in `DATABASE_URL` can read the `account` token columns. Restricting that role, and keeping the database off the public internet, matters more while those tokens are stored.

NOTE: Keeping the database off the public internet stays a deploy setting. See [The database stays off the public internet](../../reviews.md#the-database-stays-off-the-public-internet).
- `GET /api/define` responses are `Cache-Control: public` for a day. The body is a dictionary entry, which is fine to share. The word is in the URL, so origin logs and a shared cache show which words were looked up. Passage text is not in that request; it is stored in the account database only after sign-in.
