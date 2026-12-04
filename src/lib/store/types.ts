import type { LimitCode } from "@/lib/limitMessages";
import type { PaletteId } from "@/lib/palette";

export type TextItem = {
  id: string;
  title: string;
  language: string;
  /** Display name; not used as a lookup key. */
  languageLabel: string;
  content: string;
  created_at: number;
  updated_at: number;
};

/** Keyset cursor for the next older page of lookup history. */
export type LookupCursor = {
  looked_up_at: number;
  id: string;
};

export type LookupPage = {
  lookups: LookupItem[];
  /** Set when an older page exists. The pair is the last row of this page. */
  next: LookupCursor | null;
};

export type LookupItem = {
  id: string;
  language: string;
  edition: string;
  surface: string;
  sentence: string;
  /** Null if not found, or if several lemmas and none chosen yet. */
  lemma: string | null;
  status: "found" | "not_found";
  looked_up_at: number;
  /** Page titles actually shown, in order. Absent on legacy rows. */
  chain?: string[];
};

export type ContextItem = {
  id: string;
  language: string;
  lemma: string;
  sentence: string;
  created_at: number;
};

export type UserPreferences = {
  language: string;
  languageLabel: string;
  highlighting: boolean;
  palette: PaletteId;
};

export type ExportPayload = {
  version: 1;
  exported_at: string;
  preferences?: UserPreferences;
  texts: TextItem[];
  lookups: LookupItem[];
  contexts: ContextItem[];
};

export type GuestSnapshot = {
  texts: TextItem[];
  lookups: LookupItem[];
  contexts: ContextItem[];
};

export type StoreErrorCode =
  | LimitCode
  | "not_found"
  | "conflict"
  | "unauthorized"
  | "forbidden"
  | "rate_limited"
  | "offline"
  | "network"
  | "server";

export type StoreError = {
  code: StoreErrorCode;
  message: string;
  /** Current passage when a save lost a version check. */
  text?: TextItem;
};

export type StoreResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: StoreError };
