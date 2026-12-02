import type { LimitCode } from "@/lib/limitMessages";
import type { PaletteId } from "@/lib/palette";
import type { TrimmedWordResponse } from "@/lib/wiktapi/types";

export type TextRow = {
  id: string;
  title: string;
  language: string;
  /** Display name; not used as a lookup key. */
  languageLabel: string;
  content: string;
  created_at: number;
  /** Last local edit timestamp (ms). Defaults to `created_at` on older rows. */
  updated_at?: number;
  /** Empty while dirty / pending upload; ISO string once acknowledged by server. */
  synced_at: string;
  /** Server `rev` this row was last synced against (`0` or absent when never synced). */
  base_rev?: number;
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
  /** Empty while dirty / pending upload; ISO string once acknowledged by server. */
  synced_at: string;
  /** Page titles actually shown, in order. Absent on rows saved before chains. */
  chain?: string[];
  /** Server `rev` this row was last synced against (`0` or absent when never synced). */
  base_rev?: number;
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
  /** Server `rev` this row was last synced against (`0` or absent when never synced). */
  base_rev?: number;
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

export type SyncMetaRow = {
  key: "state";
  account_epoch: number;
  last_pulled_rev: number;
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
    palette: PaletteId;
  };
  texts: TextRow[];
  lookups: LookupRow[];
  contexts: ContextRow[];
};
