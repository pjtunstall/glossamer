import type { LimitCode } from "@/lib/limitMessages";
import type { PaletteId } from "@/lib/palette";

/** Wire shapes for /api/sync (ISO date strings). */

export type SyncPreferencesPayload = {
  language: string;
  languageLabel: string;
  highlighting: boolean;
  palette: PaletteId;
  updatedAt: string;
};

/** Preference edit sent with a row push. `updatedAt` is the server time last seen. */
export type SyncPreferencePush = {
  language: string;
  languageLabel: string;
  highlighting: boolean;
  palette: PaletteId;
  updatedAt: string | null;
};

export type PreferencePushStatus = "updated" | "unchanged" | "rejected";

export type SyncPullTextPayload = {
  id: string;
  title: string;
  language: string;
  languageLabel: string;
  content: string;
  createdAt: string;
  updatedAt: string;
  rev: number;
};

export type SyncPullLookupPayload = {
  id: string;
  language: string;
  edition: string;
  surface: string;
  sentence: string;
  lemma: string | null;
  status: "found" | "not_found";
  lookedUpAt: string;
  /** Page titles shown; oldest rows omit this. */
  chain?: string[];
  rev: number;
};

export type SyncPullContextPayload = {
  id: string;
  language: string;
  lemma: string;
  sentence: string;
  createdAt: string;
  rev: number;
};

export type SyncPullDeletionPayload = {
  kind: "text" | "lookup" | "context";
  id: string;
  deletedAt: string;
  rev: number;
};

export type SyncPullResponse = {
  accountEpoch: number;
  /**
   * True when `since` predates evicted tombstones (`0 < since < tombstoneFloorRev`)
   * and this client must drop clean synced rows and pull again from `since=0`.
   */
  resyncRequired?: boolean;
  preferences: SyncPreferencesPayload | null;
  texts: SyncPullTextPayload[];
  lookups: SyncPullLookupPayload[];
  contexts: SyncPullContextPayload[];
  deletions: SyncPullDeletionPayload[];
  /** Highest `rev` covered by this slice. Pass as `since` on the next pull. */
  cursor: number;
  /** True when all server changes through `cursor` have been returned. */
  done: boolean;
};

export type SyncTextPush = {
  id: string;
  title: string;
  language: string;
  languageLabel: string;
  content: string;
  createdAt: string;
  updatedAt?: string;
  /** Server `rev` this local edit was based on (`0` when never synced). */
  baseRev?: number;
};

export type SyncLookupPush = {
  id: string;
  language: string;
  edition: string;
  surface: string;
  sentence: string;
  lemma: string | null;
  status: "found" | "not_found";
  lookedUpAt: string;
  chain?: string[];
  baseRev?: number;
};

export type SyncContextPush = {
  id: string;
  language: string;
  lemma: string;
  sentence: string;
  createdAt: string;
  baseRev?: number;
};

export type SyncDeletionPush = {
  kind: "text" | "lookup" | "context";
  id: string;
  deletedAt: string;
};

export type SyncPushRequest = {
  /** Generation epoch the client last pulled; mismatched epochs abort before writing. */
  accountEpoch?: number;
  /** Client's `lastPulledRev`; lets server report whether `cursor` can advance directly. */
  cursor?: number;
  preferences?: SyncPreferencePush;
  texts?: SyncTextPush[];
  lookups?: SyncLookupPush[];
  contexts?: SyncContextPush[];
  deletions?: SyncDeletionPush[];
};

export type SyncRejection = {
  kind: "text" | "lookup" | "context";
  id: string;
  code: LimitCode;
  message: string;
};

export type SyncAcceptedItem = {
  id: string;
  rev: number;
};

export type SyncForkedText = {
  oldId: string;
  /** Current server row at `oldId`, or null if `oldId` was deleted on the server. */
  canonical: SyncPullTextPayload | null;
  /** Newly minted passage preserving this device's concurrent offline edit. */
  forked: SyncPullTextPayload;
};

export type SyncPushResponse = {
  accountEpoch: number;
  /** True when `request.accountEpoch` did not match the server's `account_epoch`. */
  epochMismatch?: boolean;
  preferences: SyncPreferencesPayload | null;
  preferencesStatus: PreferencePushStatus;
  accepted: {
    texts: SyncAcceptedItem[];
    lookups: SyncAcceptedItem[];
    contexts: SyncAcceptedItem[];
    deletions: { kind: "text" | "lookup" | "context"; id: string; rev: number }[];
  };
  /** Unedited creates refused because a tombstone already exists on the server. */
  suppressed: {
    texts: string[];
    lookups: string[];
    contexts: string[];
  };
  /** Offline passage edits preserved under a fresh id because `oldId` moved on the server. */
  forked: SyncForkedText[];
  /** Items that could not be stored (limits / validation). */
  rejected: SyncRejection[];
  /** Server's `last_rev` after this batch. */
  cursor: number;
  /** True when no other device wrote between the client's `cursor` and this batch. */
  canAdvanceCursor: boolean;
  syncedAt: string;
};
