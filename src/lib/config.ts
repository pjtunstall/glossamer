/** All tunable app values live here. */

export const EDITION = "en";

/** Characters per page of source text. */
export const PAGE_SIZE = 5000;

/** Maximum length of a saved context sentence, in characters. */
export const CONTEXT_MAX = 300;

/** Maximum length of a text title, in characters. */
export const MAX_TITLE_CHARS = 100;

/** Maximum length of one source text. */
export const MAX_TEXT_CHARS = 500_000;

/** Maximum total size of saved texts per user, in megabytes. */
export const MAX_TEXTS_MB = 20;

/** Cached definitions are evicted (LRU) above this size, in megabytes. */
export const DEFINITIONS_MAX_MB = 100;

/** Max steps followed automatically from an inflected form towards its lemma. */
export const FORM_OF_MAX_DEPTH = 3;

/**
 * Language codes where Wiktapi indexes headwords without diacritics
 * (e.g. length macrons). Lookups strip marks for these only; other
 * languages keep diacritics as significant (Swedish, etc.).
 */
export const LOOKUP_STRIP_DIACRITICS_LANGS = ["ang", "la"] as const;

/** Maximum rows per request when saving history to the server. */
export const SYNC_BATCH = 500;

/** Bump when the trimmed definition shape changes (forces refetch). */
export const DEFINITION_SCHEMA_VERSION = 1;
