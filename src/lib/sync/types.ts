import type { LimitCode } from "@/lib/limitMessages";

/** Wire shapes for /api/sync (ISO date strings). */

export type SyncPreferencesPayload = {
  language: string;
  languageLabel: string;
  highlighting: boolean;
};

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
};

export type SyncContextPayload = {
  id: string;
  language: string;
  lemma: string;
  sentence: string;
  createdAt: string;
};

export type SyncPullResponse = {
  preferences: SyncPreferencesPayload | null;
  texts: SyncTextPayload[];
  lookups: SyncLookupPayload[];
  contexts: SyncContextPayload[];
};

export type SyncPushRequest = {
  preferences?: SyncPreferencesPayload;
  texts?: SyncTextPayload[];
  lookups?: SyncLookupPayload[];
  contexts?: SyncContextPayload[];
};

export type SyncRejection = {
  kind: "text" | "lookup" | "context";
  id: string;
  code: LimitCode;
  message: string;
};

export type SyncPushResponse = {
  preferences: SyncPreferencesPayload;
  accepted: {
    texts: string[];
    lookups: string[];
    contexts: string[];
  };
  /** Items that could not be stored (limits / validation). */
  rejected: SyncRejection[];
  syncedAt: string;
};
