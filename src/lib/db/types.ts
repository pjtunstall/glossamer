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
};

export type ContextRow = {
  id: string;
  language: string;
  lemma: string;
  sentence: string;
  created_at: number;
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
