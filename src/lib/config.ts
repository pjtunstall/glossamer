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
 * Lookup history rows in one page. The list loads the next page when the
 * reader scrolls to the end. Newest rows come first.
 */
export const LOOKUP_PAGE_SIZE = 40;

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
 * Old English: Wiktapi indexes with thorn (þ). Eth in the surface
 * (ð, Ð) is rewritten to thorn (þ, Þ) for the request only. History
 * still stores the clicked spelling.
 */
export const LOOKUP_ETH_TO_THORN_LANG = "ang";

/** Maximum rows written in one database statement during import or bring. */
export const WRITE_BATCH = 500;

/**
 * Shared cap on signed-in account writes for one user.
 * A full library fits in the burst. The counters live in Redis.
 */
export const ACCOUNT_INBOUND_BURST = 100;
export const ACCOUNT_INBOUND_PER_MINUTE = 120;

/**
 * Per-isolate cap on `/api/define` and `/api/languages` for one client address.
 * Separate from the outbound Wiktapi bucket. The firewall rule is the cap
 * that holds across isolates.
 */
export const DEFINE_INBOUND_BURST = 30;
export const DEFINE_INBOUND_PER_MINUTE = 60;

/** Largest account import or bring body this server will buffer. */
export const ACCOUNT_MAX_BODY_BYTES = 48 * 1024 * 1024;

/** Close-account is accepted only while the session is younger than this. */
export const SESSION_RECENT_AGE_SECONDS = 600;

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
 * refused before it is parsed.
 */
export const WIKTAPI_MAX_BODY_BYTES = 8 * 1024 * 1024;

/**
 * One attempt for a definition or language-list fetch. The client and the
 * server both abort when this elapses. Try again is the only retry.
 */
export const LOOKUP_FETCH_TIMEOUT_MS = 20_000;

/**
 * One attempt for an account API request. The request aborts when this elapses.
 */
export const API_FETCH_TIMEOUT_MS = 30_000;

/**
 * Short pause before retrying a transient account API failure (network error,
 * timeout, or 5xx) once while online. 4xx/429 and offline states skip retry.
 * {@link RETRY_JITTER_RATIO} may shorten this pause.
 */
export const API_RETRY_DELAY_MS = 1_500;

/**
 * Largest share of a retry wait that can be removed at random.
 * Tabs that fail together then wake at different times.
 */
export const RETRY_JITTER_RATIO = 0.5;

/** First wait after a failed library stream. Each later failure doubles it. */
export const RECONNECT_STEP_MS = 1_000;

/** The stream reconnect wait stops growing here, before jitter shortens it. */
export const RECONNECT_MAX_DELAY_MS = 60_000;

/**
 * How long a quiet library stream may sit before the tab opens it again.
 * Keep this above the server's idle ping (about 60 seconds). The client adds
 * a random extra of up to {@link REALTIME_QUIET_JITTER_MS}.
 */
export const REALTIME_PING_TIMEOUT_MS = 75_000;

/** Random extra wait before replacing a stream that stayed open and then went quiet. */
export const REALTIME_QUIET_JITTER_MS = 10_000;

/** Bump when the trimmed definition shape changes (forces refetch). */
export const DEFINITION_SCHEMA_VERSION = 3;
