/**
 * All tunable app values live here. Keep Postgres CHECKs in sync (drizzle).
 * Length limits count Unicode code points (`src/lib/charLength.ts` /
 * Postgres `char_length()`), not UTF-16 code units.
 */

export const EDITION = "en";

/** Characters per page of source text. */
export const PAGE_SIZE = 5000;

/** Maximum length of a saved context sentence, in characters. */
export const CONTEXT_MAX = 300;

/**
 * Maximum length of a text title, in characters.
 * Sized to fit a phone-width dropdown with a language label beside it.
 */
export const MAX_TITLE_CHARS = 48;

/**
 * Maximum length of one source text (paste and account sync).
 * ~4 reader pages.
 */
export const MAX_TEXT_CHARS = 20_000;

/** @deprecated Use {@link MAX_TEXT_CHARS}; kept as an alias for sync code. */
export const SYNC_TEXT_CHARS = MAX_TEXT_CHARS;

/** Maximum total size of saved texts per user, in megabytes. */
export const MAX_TEXTS_MB = 20;

/** Language code (BCP 47 / Wiktionary) max length. */
export const MAX_LANGUAGE_CHARS = 32;

/** Human-readable language label max length. */
export const MAX_LANGUAGE_LABEL_CHARS = 120;

/** Wiktionary edition code max length (e.g. "en"). */
export const MAX_EDITION_CHARS = 16;

/** Looked-up surface form max length. */
export const MAX_SURFACE_CHARS = 500;

/** Settled lemma max length. */
export const MAX_LEMMA_CHARS = 500;

/**
 * Lookup history sentence max length (wider than context rows so the
 * original click window is preserved).
 */
export const MAX_LOOKUP_SENTENCE_CHARS = CONTEXT_MAX * 2;

/** Row / sync id max length (UUIDs are 36). */
export const MAX_ID_CHARS = 64;

/** Bytes per MiB used for byte-based caps and batch sizing. */
export const BYTES_PER_MB = 1024 * 1024;

/** Max UTF-8 bytes of saved texts per user ({@link MAX_TEXTS_MB}). */
export const MAX_TEXTS_BYTES = MAX_TEXTS_MB * BYTES_PER_MB;

/**
 * Max lookup history rows per user. A new row past this is refused.
 * Older rows are kept. The Postgres trigger in drizzle/0006_row_caps.sql
 * uses the same number.
 */
export const MAX_LOOKUPS = 10_000;

/**
 * Max context sentences per user. A new row past this is refused.
 * Older rows are kept. Same number in drizzle/0006_row_caps.sql.
 */
export const MAX_CONTEXTS = 10_000;

/** Cached definitions are evicted (LRU) above this size, in megabytes. */
export const DEFINITIONS_MAX_MB = 100;

/** Max steps followed automatically from an inflected form towards its lemma. */
export const FORM_OF_MAX_DEPTH = 3;

/**
 * Language codes where Wiktapi indexes headwords without diacritics
 * (e.g. length macrons). Lookups for these languages send only the
 * unmarked spelling. Every other language sends the marked spelling
 * first, then the unmarked spelling.
 */
export const LOOKUP_STRIP_DIACRITICS_LANGS = ["ang", "la"] as const;

/**
 * Old English: Wiktapi indexes with thorn (þ); eth (ð) in the surface
 * is rewritten to þ for the request only. History still stores eth.
 */
export const LOOKUP_ETH_TO_THORN_LANG = "ang";

/** Maximum rows per request when saving history to the server. */
export const SYNC_BATCH = 500;

/**
 * Shared cap on `/api/sync` and `/api/account/import` for one user.
 * A full library fits in the burst. The counters live in Redis.
 */
export const SYNC_INBOUND_BURST = 100;
export const SYNC_INBOUND_PER_MINUTE = 120;

/**
 * Per-isolate cap on `/api/define` and `/api/languages` for one client address.
 * Separate from the outbound Wiktapi bucket. The firewall rule is the cap
 * that holds across isolates.
 */
export const DEFINE_INBOUND_BURST = 30;
export const DEFINE_INBOUND_PER_MINUTE = 60;

/** Largest sync upload body this server will buffer. */
export const SYNC_MAX_BODY_BYTES = 48 * 1024 * 1024;

/**
 * Max tombstones kept per user. A further delete drops the lowest-`rev`
 * tombstone so the new id is still recorded, and advances
 * `account_sync.tombstone_floor_rev` so stale delta clients run a clean full
 * pull instead of keeping deleted rows locally.
 *
 * An evicted id can still be reinserted by a stale `base_rev = 0` push, which
 * we accept as a bounded trade-off:
 * - Unlikely in practice: passage edits update in place rather than writing
 *   tombstones, so crossing 30,000 deletions takes heavy long-term use, and
 *   resurrecting a random-UUID text or lookup also requires another device to
 *   have lost its create ACK and stayed unsynced across 30,000 later deletes
 *   (or, for deterministic context ids, an independent offline create of the
 *   same triple that stayed unsynced across 30,000 later deletes).
 * - Acceptable when it does happen: tombstones are strictly per-user, so this
 *   is not an authorization boundary; capping the table bounds storage;
 *   refusing deletes at the cap would trap users against the row/byte quotas;
 *   and rejecting old offline creates would risk silently dropping real work.
 */
export const MAX_DELETIONS = 30_000;

/** Close-account is accepted only while the session is younger than this. */
export const SESSION_FRESH_AGE_SECONDS = 600;

/** 24 hours in milliseconds: how long a server isolate remembers the Wiktapi
 * language list. Matches the public cache lifetime. */
export const LANGUAGE_LIST_TTL_MS = 86_400_000;

/**
 * Courtesy limit for outbound Wiktapi requests (hosted instance has no
 * published cap). One Redis bucket for the whole deployment.
 */
export const WIKTAPI_RATE_PER_MINUTE = 30;

/** Burst size for one lookup (headword variants + form-of chain). */
export const WIKTAPI_RATE_BURST = 8;

/**
 * How long to wait for a Wiktapi rate-limit token before failing with 429.
 * That wait is not a retry. The lookup deadline below is a separate abort.
 */
export const WIKTAPI_RATE_WAIT_MS = 5_000;

/**
 * Largest Wiktapi response body this server will buffer. A larger body is
 * refused before it is parsed. Sync downloads are not subject to this cap.
 */
export const WIKTAPI_MAX_BODY_BYTES = 8 * 1024 * 1024;

/**
 * One attempt for a definition or language-list fetch. The client and the
 * server both abort when this elapses. Try again is the only retry.
 */
export const LOOKUP_FETCH_TIMEOUT_MS = 20_000;

/**
 * One attempt for a sync download page, a sync upload, an account import,
 * or an account-data deletion. The request aborts when this elapses.
 * A background sync may repeat a timed-out or unreachable pull or push once.
 * Import, account-data deletion, and sign-out do not.
 */
export const SYNC_FETCH_TIMEOUT_MS = 30_000;

/**
 * Pause before that one background retry. Skipped when the browser is offline.
 * HTTP 429 is not retried.
 */
export const SYNC_RETRY_DELAY_MS = 3_000;

/** Bump when the trimmed definition shape changes (forces refetch). */
export const DEFINITION_SCHEMA_VERSION = 1;
