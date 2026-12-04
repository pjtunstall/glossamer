# Cross-device library events

A signed-in change is committed to Postgres as it is today. After that commit, the route appends a short event to Upstash Redis. Every other signed-in tab for that user has a Server-Sent Events request open to this app. That request is subscribed to the user's Redis channel, and it forwards the event to the browser. The browser then reloads the affected rows through the existing HTTP API.

This is not the retired offline-sync protocol. Nothing is mirrored into a per-user IndexedDB database. Guest data stays in this browser. `BroadcastChannel("glossamer.library")` stays, so two tabs in one browser still reload if Redis is down. The focus refresh stays, so a signed-in tab that slept through a dropped stream still reloads texts when it becomes visible.

The passage body is never put in the event. `GET /api/texts` already returns every passage, and such an event is rare. That download is the same one a same-browser tab already does on `BroadcastChannel`.

## How one event travels

```mermaid
flowchart LR
  write["Account route commits to Postgres"] --> emit["emit on user channel"]
  emit --> redis["Redis stream append and publish"]
  redis --> broker["GET /api/realtime on whatever instance holds the other tab"]
  broker --> browser["SSE event"]
  browser --> refetch["Existing GET for texts, lookups, or preferences"]
```

One tab keeps a chain of `GET /api/realtime` requests. Each request lives until just before the function limit, 300 seconds on Vercel Hobby with Fluid Compute, and the client opens the next one. The next request can land on a different instance. Redis does not wake an instance. An event published while nobody is subscribed waits in the stream.

The route does not poll. On start it opens Upstash's subscribe stream (`POST /subscribe/<channel>`). Redis pushes each publish down that stream, and the route writes it to the browser. Tabs that share an instance share one Redis subscription per channel. `@upstash/realtime` does this. The app adds the schema, the session check, the emits, and the reload.

Use the Redis database already configured as `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`. Realtime is a client of that database, not a separate regional service.

## Events

The channel name is `user:` plus the session user id. The browser may subscribe only to that exact name. The `default` channel is refused.

An event names a scope and, for history, a language. It does not carry row bodies.

| Scope | Emitted after | Receiver reloads |
| --- | --- | --- |
| `texts` | `POST /api/texts`, `PATCH /api/texts/[id]`, `DELETE /api/texts/[id]` | `GET /api/texts` |
| `lookups` | `POST /api/lookups`, `PATCH /api/lookups/[id]`, `DELETE /api/lookups/[id]` | The first page of `GET /api/lookups?lang=` when the open text uses that language, then context sentences for the open lemma if that panel is showing |
| `preferences` | `PUT /api/preferences` | `GET /api/preferences` |
| `library` | `POST /api/account/import`, `POST /api/account/merge`, `DELETE /api/account/data` | texts, the open language's lookups, and preferences |

A lookup write emits `lookups` with the row's language. A text whose language changed emits `texts`. The receiver's history reload follows the text it has open after that text reload.

`emit` runs only after the Postgres commit has succeeded. A failed emit is logged and does not change the HTTP status of the write. The other device still has the focus refresh and `BroadcastChannel`. A retried `POST` that hits `ON CONFLICT DO NOTHING` may emit again. A second reload of the same rows is harmless.

Closing the account goes through Better Auth `deleteUser`, which drops the user and the cascaded rows. Emit a `library` event from the before-delete hook if that hook still has the user id. The other tab also treats a later `401` on its stream, or on its next library request, as a signed-out session and clears the account view it is showing.

A missed dictionary lookup, a text save that changes nothing, and a definition cached in `glossamer-definitions` emit nothing.

## Cursor

The cursor is the Redis stream id of the last event the tab has applied, a value Redis assigned, such as `1712345678901-0`. The tab keeps it in memory and sends it on the next request as `last_ack_<channel>`. The new instance reads the stream strictly after that id. It has no other record of what an earlier instance delivered.

The route subscribes before it reads the stream. Publishes that arrive during the read sit in a buffer. The route sends the replay, drops buffered copies of events the replay already included, and then forwards the rest. That is how one connection avoids a gap at the handover.

The first request of a visit, and the first request after a reload, has no cursor. The route then starts at its own clock and does not replay earlier entries. A commit that landed after this tab fetched its library and before that read would be missed. That request is the one that reloads texts, the open language's lookups, and preferences when the stream reports that it is up. A later request sends a cursor. It applies the replayed events and does not download the library again just because the function limit closed the previous response.

A replay that fails, or a stream that has been down, reloads those same lists. A cursor older than the events Redis still holds is not an error from the browser route: the read returns whatever entries remain, and the dropped ones are simply absent. The focus refresh covers texts in that case. Extend it, still only when the tab becomes visible and the stream is not connected, to the open language's lookups and to preferences. That is the catch-up for a machine that slept longer than the stream keeps. It is not a timer.

The stream keeps the newest 500 events. Each emit sets the key to expire one day later. A quiet channel disappears after a day. A busy one keeps the newest 500.

## A stale passage save

`texts.updated_at` is already returned to the client as millisecond `updated_at` (`serializeText`). A `PATCH` or `DELETE` of a text sends that millisecond value, the one the form was filled from. The write matches the row only when `date_trunc('milliseconds', updated_at)` equals it. Truncation is required because Postgres stores microseconds and the API returns milliseconds. A strict timestamp equality would not match the value the client is holding.

A match stores the edit and sets `updated_at` to now, or deletes the row, then emits `texts`. No match leaves the row as it is and returns `409` with the current text. A missing row returns the existing not-found response.

On `409` the saving tab discards the draft, closes the form, and shows the returned passage. Until the user saves, an incoming `texts` event reloads the list but does not replace an open draft. A delete from the other device, while this draft is open, is the same: the draft stays until save, and the save then gets not-found or `409`.

Creating a text has no base version. A new lookup row does not conflict with another device's new lookup row. Preferences stay last write wins. Promoting or deleting a lookup stays last write wins. The `lookups` event reloads that language's history, so the other device sees the survivor. A promote of a row the other device already deleted returns not-found, and this tab reloads that language's history.

## What the receiving tab does

The stream is opened only while `AccountStore` is active. The provider sends the session cookie (`withCredentials`). The route's middleware is `requireAccountAuth`. It allows the connection only when every requested channel is exactly `user:` plus that user id.

When an event arrives:

- `texts` and `library` call the same reload as `BroadcastChannel`: replace the text list from `GET /api/texts`, keep the open id if it is still there, and load the first page of lookups for the open text's language. If the open text is gone, clear the history and the open definition.
- `lookups` loads the first page of that language's history when the open text uses that language.
- `preferences` applies palette and highlighting immediately. It applies language only while the paste form is closed, so an open draft keeps the language the user is editing.
- The tab ignores a reload whose store is no longer the one that subscribed. That is the same generation check the focus refresh uses.

The tab that just wrote already has the response body. The event it receives for its own write causes a second reload. That reload is the same list it just applied.

## Failure and limits

`GET /api/realtime` is an authenticated account route. It takes one account rate-limit token per connection, including each reconnect. It does not take a token per event. Set `maxDuration` to 300 on that route so the platform and `maxDurationSecs` agree. Enable Fluid Compute. The client reconnects about two seconds before the limit and resumes with its cursor.

If Redis does not answer, library writes still succeed. The stream does not start, and the tab relies on `BroadcastChannel` and the focus refresh. The browser does not receive the Redis token.

Define, languages, and auth routes are unchanged. Signed-out tabs do not open the stream.

## Work

1. Add `@upstash/realtime` and `zod`. Define one event schema and a `userChannel(userId)` helper. Set stream length and expiry. Pass the existing Redis client in.
2. Add `GET /api/realtime` with `maxDuration` 300 and a middleware that allows only `user:` plus the session user id. Reject every other channel, including `default`.
3. Subscribe from the signed-in shell. Reload when the page has no cursor yet, when a replay fails, and when the stream is down on the visibility refresh. A cursor resume only applies the replayed events. On `401`, clear the account view. Keep the cursor in the provider, which is the library's `last_ack_<channel>` parameter.
4. Emit after each successful commit listed in the table. Swallow emit errors. Add the Better Auth before-delete emit for account close.
5. Require `updated_at` on `PATCH` and `DELETE /api/texts/[id]`. Compare at millisecond precision. Return `409` and the current text when the stored millisecond differs. On `409`, discard the draft and show that text. Leave the draft in place when a `texts` event arrives while the form is open.
6. Keep `BroadcastChannel` and the focus refresh. Do not add a poll.

## Tests

- The channel check allows `user:` plus the session id and refuses `default`, a missing session, and another user's id.
- A text update with the current millisecond `updated_at` writes and moves `updated_at`. The same update with an older millisecond writes nothing and returns the current row. A delete uses the same match.
- An emit failure does not change a successful write's status.
- A `lookups` event for a language other than the open text does not call `listLookups`. A `texts` event while the form is open reloads the list and leaves the draft. A `409` replaces the draft with the returned text.

## Docs when the code lands

Update [description.md](description.md) (storage and network model), [openapi.yaml](../openapi.yaml) for the stream and the text `409`, and the glossary entry that would otherwise call this sync. Point [outstanding-issues.md](outstanding-issues.md) at the behavior that shipped, or remove the item.
