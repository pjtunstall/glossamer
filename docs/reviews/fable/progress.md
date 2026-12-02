# Review fixes

Implemented from `docs/reviews/fable/security.md` and `docs/reviews/fable/correctness.md`.

## Correctness

- **C1.** A rejected dirty preference edit now keeps its values and moves `updatedAt` to the server time, so the next push can land.
- **C2.** Sign out stays signed in when parked rows remain, instead of wiping them.
- **C3.** A push of an id the server already has is accepted only when the body matches. A different body is `conflict` and parked. Title is not part of that comparison.
- **C4.** Ids must be `[A-Za-z0-9_-]`, and sync pages are ordered with `COLLATE "C"`, so the client cursor matches the server.
- **C5.** The import note follows the sync result. It claims the account was replaced only when the upload finished without a parked row or a failed download.
- **C6.** `isTimeoutError` matches `TimeoutError` only.
- **C7.** A sync that stops because it hit the 20-round cap starts another pass, up to five. Sign out uses the same helper, then one extra flush if rows were written during it.
- **C8.** The 20 MiB text quota now sums exact UTF-8 bytes on both sides (`utf8ByteLength` in the app, `octet_length` in Postgres via `drizzle/0013_texts_quota_octet_length.sql`), so 3- and 4-byte characters are charged their true UTF-8 byte weight.
- **C9.** The too-long text error reports code points, not UTF-16 units.

## Security

- **S1.** Per-isolate token buckets: `/api/sync` per user (burst 100, 120/min), `/api/define` and `/api/languages` per client address (burst 30, 60/min). Sync uploads over 48 MiB are refused. Isolates do not share buckets, so this is not a global limit.
- **S2.** `POST` and `DELETE /api/sync`, and `DELETE /api/account/data`, reject a present `Origin` that is neither the request URL nor `BETTER_AUTH_URL`.
- **S3.** Clear account data requires a session younger than 10 minutes, same as close account.
- **S4.** `Permissions-Policy` on every response. Document responses get a nonce CSP from `src/proxy.ts` (`strict-dynamic`, `object-src 'none'`, `base-uri`, `form-action`). The home route sets `instant = false` so that nonce can be applied per request. The loading line no longer uses an inline style.
- **S6.** `sslmode` is always rewritten to `verify-full`.
- **S7.** `lookups.chain` is checked in Postgres (`drizzle/0009_lookup_chain_shape.sql`): at most 12 non-empty elements, each at most 500 characters. Migration applied.
- **S8.** The clear-data dialog says copies already on other devices stay there.

S5 (Better Auth’s auth limiter is in-memory per isolate) and S9 (a tombstone past 30,000 can be evicted, and that id can be inserted again) are unchanged. There is no shared store for the auth limiter, and the tombstone cap is the documented bound.
