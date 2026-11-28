import { SYNC_FETCH_TIMEOUT_MS } from "@/lib/config";
import type { GlossamerDB } from "@/lib/db/schema";
import { fetchWithDeadline } from "@/lib/net/fetchWithDeadline";
import { disambiguateTextTitles } from "@/lib/db/titles";
import {
  applyRemoteDeletions,
  applyServerTitles,
  listLookupUpdates,
  listTitleUpdates,
  listUnsyncedContexts,
  listUnsyncedDeletions,
  listUnsyncedLookups,
  listTextReplacements,
  listUnsyncedTexts,
  markContextsSynced,
  markDeletionsSynced,
  markLookupUpdatesSynced,
  markLookupsSynced,
  markTextsSynced,
  markTitleUpdatesSynced,
  parkSyncRejections,
  putMissingRows,
  settleContextDuplicates,
  suppressTombstonedIds,
} from "@/lib/db/unsynced";
import type { ContextRow, LookupRow, TextRow } from "@/lib/db/types";
import { SyncAborted } from "@/lib/sync/abort";
import { syncGates } from "@/lib/sync/epoch";
import {
  rejectionNotice,
  syncRoundContinues,
} from "@/lib/sync/contextRules";
import {
  advancePull,
  initialPullProgress,
  pullIsComplete,
  syncPageQuery,
  type PullProgress,
} from "@/lib/sync/paging";
import { tombstoneIdSet, withoutTombstoned } from "@/lib/sync/protocol";
import {
  readPreferences,
  writePreferenceRecord,
  type LocalPreferences,
} from "@/lib/preferences";
import {
  notePreferencePushAccepted,
  preferencePushBody,
  reconcilePull,
  reconcileRejectedPush,
  type ServerPreferences,
} from "@/lib/preferences/reconcile";
import type {
  SyncPreferencesPayload,
  SyncPullResponse,
  SyncPushRequest,
  SyncPushResponse,
} from "./types";

export type SyncResult = {
  ok: boolean;
  pulled: { texts: number; lookups: number; contexts: number };
  pushed: { texts: number; lookups: number; contexts: number };
  error?: string;
  /** True when the failure is a quota or length limit the user can act on. */
  limitError?: boolean;
  /** A refused row was parked. Shown until the user deletes it or tries again. */
  parkedNote?: string;
  /** The generation moved (logout, clear, cancel). Callers should stay quiet. */
  aborted?: boolean;
  /** Download failed. Uploads still ran. */
  pullFailed?: boolean;
  /** The upload round cap stopped while rows were still pending. */
  more?: boolean;
};

function toIso(ms: number): string {
  return new Date(ms).toISOString();
}

function fromIso(value: string): number {
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? Date.now() : ms;
}

async function rejectionLabel(
  db: GlossamerDB,
  kind: "text" | "lookup" | "context",
  id: string,
): Promise<string> {
  if (kind === "text") {
    const row = await db.texts.get(id);
    return row?.title || "that text";
  }
  if (kind === "lookup") {
    const row = await db.lookups.get(id);
    return row?.surface || "that lookup";
  }
  const row = await db.contexts.get(id);
  return row?.lemma || "that sentence";
}

function abortedResult(): SyncResult {
  return {
    ok: false,
    aborted: true,
    pulled: { texts: 0, lookups: 0, contexts: 0 },
    pushed: { texts: 0, lookups: 0, contexts: 0 },
  };
}

function serverPreferences(
  payload: SyncPreferencesPayload | null,
): ServerPreferences | null {
  if (!payload?.updatedAt) return null;
  return {
    language: payload.language,
    languageLabel: payload.languageLabel || payload.language,
    highlighting: payload.highlighting,
    updatedAt: payload.updatedAt,
  };
}

type PushBatchResult = {
  payload: SyncPushResponse;
  sentTitles: { id: string; title: string }[];
  sentLookupUpdates: { id: string; lemma: string | null; chain: string[] }[];
};

async function pushBatch(
  db: GlossamerDB,
  prefs: LocalPreferences | null,
): Promise<PushBatchResult | null> {
  const [texts, lookups, contexts, replacements] = await Promise.all([
    listUnsyncedTexts(db),
    listUnsyncedLookups(db),
    listUnsyncedContexts(db),
    listTextReplacements(db),
  ]);

  const [deletionRows, titleRows, lookupUpdateRows] = await Promise.all([
    listUnsyncedDeletions(db),
    listTitleUpdates(db),
    listLookupUpdates(db),
  ]);
  const deadTexts = tombstoneIdSet(deletionRows, "text");
  const deadLookups = tombstoneIdSet(deletionRows, "lookup");
  const deadContexts = tombstoneIdSet(deletionRows, "context");
  const sentTitles = withoutTombstoned(titleRows, deadTexts).map((row) => ({
    id: row.id,
    title: row.title,
  }));
  const sentLookupUpdates = withoutTombstoned(lookupUpdateRows, deadLookups).map(
    (row) => ({
      id: row.id,
      lemma: row.lemma,
      chain: row.chain ?? [],
    }),
  );
  const preferenceBody = prefs ? preferencePushBody(prefs) : null;
  const body: SyncPushRequest = {
    ...(preferenceBody ? { preferences: preferenceBody } : {}),
    deletions: deletionRows.map((row) => ({
      kind: row.kind,
      id: row.id,
      deletedAt: toIso(row.deleted_at),
    })),
    titleUpdates: sentTitles,
    lookupUpdates: sentLookupUpdates,
    texts: withoutTombstoned(texts, deadTexts).map((row) => ({
      id: row.id,
      title: row.title,
      language: row.language,
      languageLabel: row.languageLabel,
      content: row.content,
      createdAt: toIso(row.created_at),
    })),
    lookups: withoutTombstoned(lookups, deadLookups).map((row) => ({
      id: row.id,
      language: row.language,
      edition: row.edition,
      surface: row.surface,
      sentence: row.sentence,
      lemma: row.lemma,
      status: row.status,
      lookedUpAt: toIso(row.looked_up_at),
      ...(row.chain && row.chain.length > 0 ? { chain: row.chain } : {}),
    })),
    contexts: withoutTombstoned(contexts, deadContexts).map((row) => ({
      id: row.id,
      language: row.language,
      lemma: row.lemma,
      sentence: row.sentence,
      createdAt: toIso(row.created_at),
    })),
    textReplacements: replacements.flatMap((row) => {
      if (!row.replaces_id) return [];
      return [
        {
          oldId: row.replaces_id,
          text: {
            id: row.id,
            title: row.title,
            language: row.language,
            languageLabel: row.languageLabel,
            content: row.content,
            createdAt: toIso(row.created_at),
          },
        },
      ];
    }),
  };

  let response: Response;
  try {
    response = await fetchWithDeadline(
      "/api/sync",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
      SYNC_FETCH_TIMEOUT_MS,
    );
  } catch {
    return null;
  }
  if (!response.ok) return null;
  const payload = (await response.json()) as SyncPushResponse;
  if (!Array.isArray(payload.rejected)) payload.rejected = [];
  if (!payload.suppressed) {
    payload.suppressed = { texts: [], lookups: [], contexts: [] };
  }
  if (!payload.accepted.deletions) payload.accepted.deletions = [];
  if (!payload.accepted.titleUpdates) payload.accepted.titleUpdates = [];
  if (!payload.accepted.lookupUpdates) payload.accepted.lookupUpdates = [];
  if (!payload.settled) payload.settled = { contexts: [] };
  return { payload, sentTitles, sentLookupUpdates };
}

async function fetchSyncPage(
  progress: PullProgress,
): Promise<SyncPullResponse | null> {
  const query = syncPageQuery(progress);
  let response: Response;
  try {
    response = await fetchWithDeadline(
      query ? `/api/sync?${query}` : "/api/sync",
      undefined,
      SYNC_FETCH_TIMEOUT_MS,
    );
  } catch {
    return null;
  }
  if (!response.ok) return null;
  const payload = (await response.json()) as SyncPullResponse;
  if (!payload?.page || !Array.isArray(payload.texts)) return null;
  if (!Array.isArray(payload.lookups) || !Array.isArray(payload.contexts)) {
    return null;
  }
  if (!Array.isArray(payload.deletions)) payload.deletions = [];
  return payload;
}

/** Every page of every kind. Null when a page fails or the cursor stalls. */
export async function fetchAccountSnapshot(): Promise<SyncPullResponse | null> {
  let progress = initialPullProgress();
  const merged: SyncPullResponse = {
    preferences: null,
    texts: [],
    lookups: [],
    contexts: [],
    deletions: [],
    page: {
      texts: { done: true, next: null },
      lookups: { done: true, next: null },
      contexts: { done: true, next: null },
      deletions: { done: true, next: null },
    },
  };
  for (let i = 0; i < 10_000 && !pullIsComplete(progress); i += 1) {
    const page = await fetchSyncPage(progress);
    if (!page) return null;
    merged.preferences = page.preferences;
    merged.texts.push(...page.texts);
    merged.lookups.push(...page.lookups);
    merged.contexts.push(...page.contexts);
    merged.deletions.push(...page.deletions);
    const step = advancePull(progress, page.page);
    if (step.status === "stuck") return null;
    progress = step.progress;
  }
  return pullIsComplete(progress) ? merged : null;
}

async function applyPullPage(
  db: GlossamerDB,
  remote: SyncPullResponse,
  stillCurrent: () => boolean,
): Promise<{ texts: number; lookups: number; contexts: number }> {
  writePreferenceRecord(
    reconcilePull(readPreferences(), serverPreferences(remote.preferences)),
  );

  const nowIso = new Date().toISOString();
  const textRows: TextRow[] = remote.texts.map((row) => ({
    id: row.id,
    title: row.title,
    language: row.language,
    languageLabel: row.languageLabel,
    content: row.content,
    created_at: fromIso(row.createdAt),
    synced_at: nowIso,
    title_dirty: false,
  }));
  const lookupRows: LookupRow[] = remote.lookups.map((row) => ({
    id: row.id,
    language: row.language,
    edition: row.edition,
    surface: row.surface,
    sentence: row.sentence,
    lemma: row.lemma,
    status: row.status,
    looked_up_at: fromIso(row.lookedUpAt),
    synced_at: nowIso,
    ...(row.chain && row.chain.length > 0 ? { chain: row.chain } : {}),
  }));
  const contextRows: ContextRow[] = remote.contexts.map((row) => ({
    id: row.id,
    language: row.language,
    lemma: row.lemma,
    sentence: row.sentence,
    created_at: fromIso(row.createdAt),
    synced_at: nowIso,
  }));

  if (!stillCurrent()) throw new SyncAborted();
  await applyRemoteDeletions(
    db,
    remote.deletions.map((row) => ({
      kind: row.kind,
      id: row.id,
      deleted_at: fromIso(row.deletedAt),
      synced_at: nowIso,
    })),
    stillCurrent,
  );

  if (!stillCurrent()) throw new SyncAborted();
  const pulled = await putMissingRows(
    db,
    { texts: textRows, lookups: lookupRows, contexts: contextRows },
    stillCurrent,
  );

  if (!stillCurrent()) throw new SyncAborted();
  await applyServerTitles(
    db,
    remote.texts.map((row) => ({ id: row.id, title: row.title })),
    stillCurrent,
  );
  return pulled;
}

/**
 * Exchange rows with the server while signed in.
 * Pull missing remotes first, disambiguate local titles, then push unsynced.
 * `onAccountTexts` runs when a download page contains at least one text, before that page is applied.
 */
export async function runAccountSync(
  db: GlossamerDB,
  epoch: number,
  onAccountTexts?: () => void,
): Promise<SyncResult> {
  const stillCurrent = () => syncGates(epoch).apply;
  try {
    let pullFailed = false;
    let pulled = { texts: 0, lookups: 0, contexts: 0 };
    let progress = initialPullProgress();
    try {
      for (let i = 0; i < 10_000 && !pullIsComplete(progress); i += 1) {
        if (!stillCurrent()) return abortedResult();
        const remote = await fetchSyncPage(progress);
        if (!stillCurrent()) return abortedResult();
        if (!remote) {
          pullFailed = true;
          break;
        }
        if (remote.texts.length > 0) onAccountTexts?.();
        const pagePulled = await applyPullPage(db, remote, stillCurrent);
        pulled = {
          texts: pulled.texts + pagePulled.texts,
          lookups: pulled.lookups + pagePulled.lookups,
          contexts: pulled.contexts + pagePulled.contexts,
        };
        const step = advancePull(progress, remote.page);
        if (step.status === "stuck") {
          pullFailed = true;
          break;
        }
        progress = step.progress;
      }
      if (!pullIsComplete(progress)) pullFailed = true;
    } catch (error) {
      if (error instanceof SyncAborted) throw error;
      pullFailed = true;
    }

    if (!stillCurrent()) return abortedResult();
    // Empty titles → "Untitled {language}"; colliding locals get " 2", " 3", …
    await disambiguateTextTitles(db, stillCurrent);

    const pushed = { texts: 0, lookups: 0, contexts: 0 };

    let limitMessage: string | undefined;
    let parkedMessage: string | undefined;
    let sentPreferences: LocalPreferences | null = null;
    let more = false;

    for (let round = 0; round < 20; round += 1) {
      if (!syncGates(epoch).push) return abortedResult();
      const prefsNow = readPreferences();
      const sendPreferences = prefsNow.dirty && !sentPreferences;
      if (sendPreferences) sentPreferences = prefsNow;
      const batch = await pushBatch(db, sendPreferences ? prefsNow : null);
      if (!syncGates(epoch).push) return abortedResult();
      if (!batch) {
        return {
          ok: false,
          pulled,
          pushed,
          pullFailed,
          error: "Could not upload local changes.",
        };
      }

      const pushResult = batch.payload;
      if (pushResult.rejected.length > 0 && (!limitMessage || !parkedMessage)) {
        const labels = new Map<string, string>();
        for (const item of pushResult.rejected) {
          labels.set(item.id, await rejectionLabel(db, item.kind, item.id));
        }
        const notice = rejectionNotice(pushResult.rejected, labels);
        if (notice.limitMessage && !limitMessage) limitMessage = notice.limitMessage;
        if (notice.parkedMessage && !parkedMessage) {
          parkedMessage = notice.parkedMessage;
        }
      }

      const at = pushResult.syncedAt;
      const serverPrefs = serverPreferences(pushResult.preferences);
      if (
        pushResult.preferencesStatus === "rejected" &&
        serverPrefs &&
        syncGates(epoch).apply
      ) {
        writePreferenceRecord(
          reconcileRejectedPush(readPreferences(), serverPrefs),
        );
      } else if (
        pushResult.preferencesStatus === "updated" &&
        serverPrefs &&
        sentPreferences &&
        syncGates(epoch).apply
      ) {
        writePreferenceRecord(
          notePreferencePushAccepted(
            readPreferences(),
            sentPreferences,
            serverPrefs.updatedAt,
          ),
        );
      }
      await Promise.all([
        markTextsSynced(db, pushResult.accepted.texts, at),
        markLookupsSynced(db, pushResult.accepted.lookups, at),
        markContextsSynced(db, pushResult.accepted.contexts, at),
        markDeletionsSynced(db, pushResult.accepted.deletions ?? [], at),
        markTitleUpdatesSynced(
          db,
          batch.sentTitles,
          pushResult.accepted.titleUpdates ?? [],
          at,
        ),
        markLookupUpdatesSynced(
          db,
          batch.sentLookupUpdates,
          pushResult.accepted.lookupUpdates ?? [],
          at,
        ),
        suppressTombstonedIds(
          db,
          pushResult.suppressed ?? { texts: [], lookups: [], contexts: [] },
          at,
        ),
        settleContextDuplicates(db, pushResult.settled?.contexts ?? [], at),
        parkSyncRejections(db, pushResult.rejected),
      ]);
      pushed.texts += pushResult.accepted.texts.length;
      pushed.lookups += pushResult.accepted.lookups.length;
      pushed.contexts += pushResult.accepted.contexts.length;

      const suppressed = pushResult.suppressed ?? {
        texts: [],
        lookups: [],
        contexts: [],
      };
      const progressed =
        pushResult.accepted.texts.length > 0 ||
        pushResult.accepted.lookups.length > 0 ||
        pushResult.accepted.contexts.length > 0 ||
        (pushResult.accepted.deletions ?? []).length > 0 ||
        (pushResult.accepted.titleUpdates ?? []).length > 0 ||
        (pushResult.accepted.lookupUpdates ?? []).length > 0 ||
        suppressed.texts.length +
          suppressed.lookups.length +
          suppressed.contexts.length >
          0 ||
        (pushResult.settled?.contexts.length ?? 0) > 0 ||
        pushResult.rejected.length > 0;
      const stillPending =
        (await listUnsyncedTexts(db, 1)).length +
        (await listUnsyncedLookups(db, 1)).length +
        (await listUnsyncedContexts(db, 1)).length +
        (await listUnsyncedDeletions(db, 1)).length +
        (await listTitleUpdates(db, 1)).length +
        (await listLookupUpdates(db, 1)).length +
        (await listTextReplacements(db, 1)).length;
      if (!syncRoundContinues(progressed, stillPending)) break;
      more = round === 19;
    }

    if (limitMessage) {
      return {
        ok: false,
        pulled,
        pushed,
        pullFailed,
        error: parkedMessage ? `${limitMessage} ${parkedMessage}` : limitMessage,
        limitError: true,
        parkedNote: parkedMessage,
        more: false,
      };
    }

    return {
      ok: true,
      pulled,
      pushed,
      pullFailed,
      more,
      ...(parkedMessage ? { parkedNote: parkedMessage } : {}),
      ...(pullFailed && !parkedMessage
        ? { error: "Could not download account data." }
        : {}),
    };
  } catch (error) {
    if (error instanceof SyncAborted) return abortedResult();
    return {
      ok: false,
      pulled: { texts: 0, lookups: 0, contexts: 0 },
      pushed: { texts: 0, lookups: 0, contexts: 0 },
      error: "Sync failed.",
    };
  }
}

const MAX_SYNC_PASSES = 5;

/** Keep uploading when a pass stops only because it hit the round cap. */
export async function runAccountSyncUntilQuiet(
  db: GlossamerDB,
  epoch: number,
  onAccountTexts?: () => void,
): Promise<SyncResult> {
  let result = await runAccountSync(db, epoch, onAccountTexts);
  for (let pass = 1; pass < MAX_SYNC_PASSES; pass += 1) {
    if (!result.more || !result.ok || result.aborted) break;
    if (!syncGates(epoch).push) return { ...result, aborted: true, more: false };
    result = await runAccountSync(db, epoch, onAccountTexts);
  }
  return result;
}

