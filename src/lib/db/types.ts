import type { LimitCode } from "@/lib/limitMessages";
import type { TrimmedWordResponse } from "@/lib/wiktapi/types";

export type TextRow = {
  id: string;
  title: string;
  language: string;
  /** Display name; not used as a lookup key. */
  languageLabel: string;
  content: string;
  created_at: number;
  /** Empty until synced to the server (accounts). */
  synced_at: string;
  /**
   * Local title differs from the server. Absent on old rows, which means false.
   * A synced body is not edited in place.
   */
  title_dirty?: boolean;
  /**
   * This unsynced row replaces a synced text. The old id's tombstone is pushed
   * with this row in one server transaction, not as a separate delete.
   */
  replaces_id?: string;
  /** Server refused this row. It stays out of later sync batches. */
  sync_error?: LimitCode;
};

export type LookupRow = {
  id: string;
  language: string;
  edition: string;
  surface: string;
  sentence: string;
  /** Null if not found, or if several lemmas and none chosen yet. */
  lemma: string | null;
  status: "found" | "not_found";
  looked_up_at: number;
  /** Empty until synced to the server (accounts). */
  synced_at: string;
  /** Page titles actually shown, in order. Absent on rows saved before chains. */
  chain?: string[];
  /**
   * A synced miss became a hit. Pushed as a lookup update, not a new insert.
   * Absent means false.
   */
  found_dirty?: boolean;
  /** Server refused this row. It stays out of later sync batches. */
  sync_error?: LimitCode;
};

export type ContextRow = {
  id: string;
  language: string;
  lemma: string;
  sentence: string;
  created_at: number;
  synced_at: string;
  /** Server refused this row. It stays out of later sync batches. */
  sync_error?: LimitCode;
};

export type RowKind = "text" | "lookup" | "context";

export type DeletionRow = {
  kind: RowKind;
  id: string;
  deleted_at: number;
  /** Empty until the server has stored this tombstone. */
  synced_at: string;
};

export type DefinitionRow = {
  /** Composite key parts — Dexie multi-entry primary key. */
  edition: string;
  language: string;
  headword: string;
  entry: TrimmedWordResponse;
  fetched_at: number;
  last_accessed_at: number;
  schema_version: number;
};

export type GuestExport = {
  version: 1;
  exported_at: string;
  preferences: {
    language: string;
    languageLabel: string;
    highlighting: boolean;
  };
  texts: TextRow[];
  lookups: LookupRow[];
  contexts: ContextRow[];
};
