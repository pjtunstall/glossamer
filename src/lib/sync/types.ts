import type { LimitCode } from "@/lib/limitMessages";

/** Wire shapes for /api/sync (ISO date strings). */

export type SyncPreferencesPayload = {
  language: string;
  languageLabel: string;
  highlighting: boolean;
  updatedAt: string;
};

/** Preference edit sent with a row push. `updatedAt` is the server time last seen. */
export type SyncPreferencePush = {
  language: string;
  languageLabel: string;
  highlighting: boolean;
  updatedAt: string | null;
};

export type PreferencePushStatus = "updated" | "unchanged" | "rejected";

export type SyncTextPayload = {
  id: string;
  title: string;
  language: string;
  languageLabel: string;
  content: string;
  createdAt: string;
};

export type SyncLookupPayload = {
  id: string;
  language: string;
  edition: string;
  surface: string;
  sentence: string;
  lemma: string | null;
  status: "found" | "not_found";
  lookedUpAt: string;
  /** Page titles shown, oldest rows omit this. */
  chain?: string[];
};

/** A stored miss that is now a hit. Other lookup fields are not updated. */
export type SyncLookupUpdate = {
  id: string;
  lemma: string | null;
  chain: string[];
};

export type SyncContextPayload = {
  id: string;
  language: string;
  lemma: string;
  sentence: string;
  createdAt: string;
};

export type SyncDeletionPayload = {
  kind: "text" | "lookup" | "context";
  id: string;
  deletedAt: string;
};

export type SyncTitleUpdate = {
  id: string;
  title: string;
};

/** Delete `oldId` and insert `text` in one server transaction. */
export type SyncTextReplacement = {
  oldId: string;
  text: SyncTextPayload;
};

export type SyncIdPage = {
  done: boolean;
  /** Last id on this page. The next request asks for ids after it. */
  next: string | null;
};

export type SyncDeletionPage = {
  done: boolean;
  next: { kind: "text" | "lookup" | "context"; id: string } | null;
};

export type SyncPullResponse = {
  preferences: SyncPreferencesPayload | null;
  texts: SyncTextPayload[];
  lookups: SyncLookupPayload[];
  contexts: SyncContextPayload[];
  deletions: SyncDeletionPayload[];
  /** Each kind is finished only when `done` is true. Omitted ids are not deletes. */
  page: {
    texts: SyncIdPage;
    lookups: SyncIdPage;
    contexts: SyncIdPage;
    deletions: SyncDeletionPage;
  };
};

export type SyncPushRequest = {
  preferences?: SyncPreferencePush;
  texts?: SyncTextPayload[];
  lookups?: SyncLookupPayload[];
  contexts?: SyncContextPayload[];
  deletions?: SyncDeletionPayload[];
  /** Title only. Content is not updated. */
  titleUpdates?: SyncTitleUpdate[];
  /** `not_found` → `found` for an id the server already has. */
  lookupUpdates?: SyncLookupUpdate[];
  /**
   * Synced body/language edit. The old id is tombstoned and the new text is
   * inserted in one transaction.
   */
  textReplacements?: SyncTextReplacement[];
};

export type SyncRejection = {
  kind: "text" | "lookup" | "context";
  id: string;
  code: LimitCode;
  message: string;
};

export type SyncPushResponse = {
  preferences: SyncPreferencesPayload | null;
  preferencesStatus: PreferencePushStatus;
  accepted: {
    texts: string[];
    lookups: string[];
    contexts: string[];
    deletions: { kind: "text" | "lookup" | "context"; id: string }[];
    titleUpdates: string[];
    lookupUpdates: string[];
  };
  /**
   * Creates the server refused because a tombstone already exists.
   * The client drops the local row.
   */
  suppressed: {
    texts: string[];
    lookups: string[];
    contexts: string[];
  };
  /**
   * A context whose sentence was already stored under another id.
   * The client drops `droppedId` and keeps `canonicalId`.
   */
  settled: {
    contexts: { droppedId: string; canonicalId: string }[];
  };
  /** Items that could not be stored (limits / validation). */
  rejected: SyncRejection[];
  syncedAt: string;
};
