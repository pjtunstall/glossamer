import { SYNC_TEXT_CHARS } from "@/lib/config";
import {
  boolean,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { user } from "./auth";

/**
 * Per-user preferences (last language + highlighting). Synced while signed in.
 * `userId` matches Better Auth's `user.id`.
 */
export const preferences = pgTable("preferences", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  language: text("language").notNull().default("?"),
  languageLabel: text("language_label").notNull().default("Any"),
  highlighting: boolean("highlighting").notNull().default(true),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/**
 * Source texts. Content length must be ≤ {@link SYNC_TEXT_CHARS}
 * (same as the paste limit).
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
    syncedAt: timestamp("synced_at", { withTimezone: true }),
  },
  (table) => [primaryKey({ columns: [table.userId, table.id] })],
);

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
    status: text("status", { enum: ["found", "not_found"] }).notNull(),
    lookedUpAt: timestamp("looked_up_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    syncedAt: timestamp("synced_at", { withTimezone: true }),
  },
  (table) => [primaryKey({ columns: [table.userId, table.id] })],
);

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
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.id] }),
    uniqueIndex("contexts_user_lang_lemma_sentence").on(
      table.userId,
      table.language,
      table.lemma,
      table.sentence,
    ),
  ],
);

export { SYNC_TEXT_CHARS };
