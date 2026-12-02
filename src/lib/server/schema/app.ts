import {
  CONTEXT_MAX,
  MAX_EDITION_CHARS,
  MAX_ID_CHARS,
  MAX_LANGUAGE_CHARS,
  MAX_LANGUAGE_LABEL_CHARS,
  MAX_LEMMA_CHARS,
  MAX_LOOKUP_SENTENCE_CHARS,
  MAX_SURFACE_CHARS,
  MAX_TEXT_CHARS,
  MAX_TITLE_CHARS,
  SYNC_TEXT_CHARS,
} from "@/lib/config";
import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { user } from "./auth";

/** Embed a numeric limit as a SQL literal (CHECK constraints cannot use binds). */
function lim(n: number) {
  return sql.raw(String(n));
}

/**
 * Per-user sync state: generation epoch (incremented on Clear Data and
 * Signed-In Import), monotonic revision watermark (`last_rev`), and the
 * highest `rev` of any evicted tombstone (`tombstone_floor_rev`).
 * Locking this row with `FOR UPDATE` serializes sync writes for one user
 * so `rev` values commit in contiguous order without cross-user contention.
 */
export const accountSync = pgTable("account_sync", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  accountEpoch: integer("account_epoch").notNull().default(1),
  lastRev: integer("last_rev").notNull().default(0),
  tombstoneFloorRev: integer("tombstone_floor_rev").notNull().default(0),
});

/**
 * Per-user preferences (language, highlighting, palette). Synced while signed in.
 * `userId` matches Better Auth's `user.id`.
 */
export const preferences = pgTable(
  "preferences",
  {
    userId: text("user_id")
      .primaryKey()
      .references(() => user.id, { onDelete: "cascade" }),
    language: text("language").notNull().default("?"),
    languageLabel: text("language_label").notNull().default("Any"),
    highlighting: boolean("highlighting").notNull().default(true),
    palette: text("palette").notNull().default("sand"),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check(
      "preferences_language_len",
      sql`char_length(${table.language}) <= ${lim(MAX_LANGUAGE_CHARS)}`,
    ),
    check(
      "preferences_language_label_len",
      sql`char_length(${table.languageLabel}) <= ${lim(MAX_LANGUAGE_LABEL_CHARS)}`,
    ),
    check(
      "preferences_palette",
      sql`${table.palette} in ('sand', 'ash')`,
    ),
  ],
);

/**
 * Ids the user has deleted. Kept so a delayed create of the same id cannot
 * restore the row, and so other devices receive the deletion in delta pulls.
 * At most 30,000 rows per user (`MAX_DELETIONS`). A further insert drops the
 * lowest-`rev` tombstone first and advances `account_sync.tombstone_floor_rev`
 * (`drizzle/0014_tombstone_floor_rev.sql`).
 */
export const deletions = pgTable(
  "deletions",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    id: text("id").notNull(),
    deletedAt: timestamp("deleted_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    rev: integer("rev").notNull().default(0),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.kind, table.id] }),
    index("deletions_user_rev_idx").on(table.userId, table.rev),
    check(
      "deletions_kind",
      sql`${table.kind} in ('text', 'lookup', 'context')`,
    ),
    check(
      "deletions_id_len",
      sql`char_length(${table.id}) <= ${lim(MAX_ID_CHARS)}`,
    ),
  ],
);

/**
 * Source texts. Content length must be ≤ {@link MAX_TEXT_CHARS}
 * (same as the paste limit). The quota trigger takes a per-user advisory
 * lock before insert or size-changing update, then sums all other rows.
 */
export const texts = pgTable(
  "texts",
  {
    id: text("id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    language: text("language").notNull(),
    languageLabel: text("language_label").notNull(),
    content: text("content").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    syncedAt: timestamp("synced_at", { withTimezone: true }),
    rev: integer("rev").notNull().default(0),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.id] }),
    index("texts_user_rev_idx").on(table.userId, table.rev),
    check("texts_id_len", sql`char_length(${table.id}) <= ${lim(MAX_ID_CHARS)}`),
    check(
      "texts_title_len",
      sql`char_length(${table.title}) <= ${lim(MAX_TITLE_CHARS)}`,
    ),
    check(
      "texts_language_len",
      sql`char_length(${table.language}) <= ${lim(MAX_LANGUAGE_CHARS)}`,
    ),
    check(
      "texts_language_label_len",
      sql`char_length(${table.languageLabel}) <= ${lim(MAX_LANGUAGE_LABEL_CHARS)}`,
    ),
    check(
      "texts_content_len",
      sql`char_length(${table.content}) <= ${lim(MAX_TEXT_CHARS)}`,
    ),
  ],
);

/** History rows. A before-insert trigger refuses a new id past MAX_LOOKUPS. */
export const lookups = pgTable(
  "lookups",
  {
    id: text("id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    language: text("language").notNull(),
    edition: text("edition").notNull().default("en"),
    surface: text("surface").notNull(),
    sentence: text("sentence").notNull().default(""),
    lemma: text("lemma"),
    /** Page titles shown for this lookup. Null on rows from before chains. */
    chain: text("chain").array(),
    status: text("status", { enum: ["found", "not_found"] }).notNull(),
    lookedUpAt: timestamp("looked_up_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    syncedAt: timestamp("synced_at", { withTimezone: true }),
    rev: integer("rev").notNull().default(0),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.id] }),
    index("lookups_user_rev_idx").on(table.userId, table.rev),
    check(
      "lookups_id_len",
      sql`char_length(${table.id}) <= ${lim(MAX_ID_CHARS)}`,
    ),
    check(
      "lookups_language_len",
      sql`char_length(${table.language}) <= ${lim(MAX_LANGUAGE_CHARS)}`,
    ),
    check(
      "lookups_edition_len",
      sql`char_length(${table.edition}) <= ${lim(MAX_EDITION_CHARS)}`,
    ),
    check(
      "lookups_surface_len",
      sql`char_length(${table.surface}) <= ${lim(MAX_SURFACE_CHARS)}`,
    ),
    check(
      "lookups_sentence_len",
      sql`char_length(${table.sentence}) <= ${lim(MAX_LOOKUP_SENTENCE_CHARS)}`,
    ),
    check(
      "lookups_lemma_len",
      sql`${table.lemma} IS NULL OR char_length(${table.lemma}) <= ${lim(MAX_LEMMA_CHARS)}`,
    ),
    check(
      "lookups_chain_shape",
      sql`glossamer_lookup_chain_ok(${table.chain})`,
    ),
  ],
);

/** Context sentences. A before-insert trigger refuses a new id past MAX_CONTEXTS. */
export const contexts = pgTable(
  "contexts",
  {
    id: text("id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    language: text("language").notNull(),
    lemma: text("lemma").notNull(),
    sentence: text("sentence").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    syncedAt: timestamp("synced_at", { withTimezone: true }),
    rev: integer("rev").notNull().default(0),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.id] }),
    index("contexts_user_rev_idx").on(table.userId, table.rev),
    uniqueIndex("contexts_user_lang_lemma_sentence").on(
      table.userId,
      table.language,
      table.lemma,
      table.sentence,
    ),
    check(
      "contexts_id_len",
      sql`char_length(${table.id}) <= ${lim(MAX_ID_CHARS)}`,
    ),
    check(
      "contexts_language_len",
      sql`char_length(${table.language}) <= ${lim(MAX_LANGUAGE_CHARS)}`,
    ),
    check(
      "contexts_lemma_len",
      sql`char_length(${table.lemma}) <= ${lim(MAX_LEMMA_CHARS)}`,
    ),
    check(
      "contexts_sentence_len",
      sql`char_length(${table.sentence}) <= ${lim(CONTEXT_MAX)}`,
    ),
  ],
);

export { SYNC_TEXT_CHARS };
