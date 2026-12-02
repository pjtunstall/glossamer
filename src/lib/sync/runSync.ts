import type { GlossamerDB } from "@/lib/db/schema";
import { normalizePalette } from "@/lib/palette";
import { disambiguateTextTitles } from "@/lib/db/titles";
import type { ContextRow, LookupRow, TextRow } from "@/lib/db/types";
import {
  applyDeltaPullSlice,
  applyForkedTexts,
  listUnsyncedContexts,
  listUnsyncedDeletions,
  listUnsyncedLookups,
  listUnsyncedTexts,
  markContextsSynced,
  markDeletionsSynced,
  markLookupsSynced,
  markTextsSynced,
  parkSyncRejections,
  readSyncMeta,
  resetForCompactedPull,
  resetForNewAccountEpoch,
  suppressTombstonedIds,
  writeSyncMeta,
} from "@/lib/db/unsynced";
import {
  fetchSyncTransport,
  logTransportFailure,
  transportMessage,
  type TransportFailure,
} from "@/lib/sync/transport";
import {
  readPreferences,
  resetPreferences,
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
import { SyncAborted } from "@/lib/sync/abort";
import {
  rejectionNotice,
  syncRoundContinues,
} from "@/lib/sync/contextRules";
import { syncGates } from "@/lib/sync/epoch";
import { advanceRevCursor, syncSliceQuery } from "@/lib/sync/paging";
import { tombstoneIdSet, withoutTombstoned } from "@/lib/sync/protocol";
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
  /** Old text id -> forked text id when a concurrent offline edit forked. */
  forkedIds?: Map<string, string>;
  error?: string;
  /** True when the failure is a quota or length limit the user can act on. */
  limitError?: boolean;
  /** A refused row was parked. Shown until the user deletes it or tries again. */
  parkedNote?: string;
  /** The epoch moved (sign-out, clear, cancel). Callers should stay quiet. */
  aborted?: boolean;
  /** Download failed. Uploads still ran. */
  pullFailed?: boolean;
  /** The upload round cap stopped while rows were still pending. */
  more?: boolean;
};

function toIso(ms: number): string {
  return new Date(ms).toISOString();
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
    palette: normalizePalette(payload.palette),
    updatedAt: payload.updatedAt,
  };
}

type PushBatchResult = {
  payload: SyncPushResponse;
  sentTexts: TextRow[];
  sentLookups: LookupRow[];
  sentContexts: ContextRow[];
};

type TransportOpts = {
  /** Repeat one timed-out or unreachable request. Sign-out leaves this off. */
  retry: boolean;
  stillCurrent: () => boolean;
};

export type SyncRunOptions = {
  /** Background sync may repeat one timed-out or unreachable pull or push. */
  retryTransient?: boolean;
};

function downloadFailureNote(failure: TransportFailure | undefined): string {
  const base = failure
    ? transportMessage("download", failure)
    : "Could not download account data.";
  return `${base} Local changes were still uploaded.`;
}

async function pushBatch(
  db: GlossamerDB,
  prefs: LocalPreferences | null,
  accountEpoch: number,
  cursor: number,
  transport: TransportOpts,
): Promise<PushBatchResult | { failure: TransportFailure }> {
  const [texts, lookups, contexts, deletionRows] = await Promise.all([
    listUnsyncedTexts(db),
    listUnsyncedLookups(db),
    listUnsyncedContexts(db),
    listUnsyncedDeletions(db),
  ]);

  const deadTexts = tombstoneIdSet(deletionRows, "text");
  const deadLookups = tombstoneIdSet(deletionRows, "lookup");
  const deadContexts = tombstoneIdSet(deletionRows, "context");

  const sentTexts = withoutTombstoned(texts, deadTexts);
  const sentLookups = withoutTombstoned(lookups, deadLookups);
  const sentContexts = withoutTombstoned(contexts, deadContexts);
  const preferenceBody = prefs ? preferencePushBody(prefs) : null;

  const hasWork =
    Boolean(preferenceBody) ||
    deletionRows.length > 0 ||
    sentTexts.length > 0 ||
    sentLookups.length > 0 ||
    sentContexts.length > 0;

  if (!hasWork) {
    return {
      payload: {
        accountEpoch,
        preferences: null,
        preferencesStatus: "unchanged",
        accepted: { texts: [], lookups: [], contexts: [], deletions: [] },
        suppressed: { texts: [], lookups: [], contexts: [] },
        forked: [],
        rejected: [],
        cursor,
        canAdvanceCursor: true,
        syncedAt: new Date().toISOString(),
      },
      sentTexts: [],
      sentLookups: [],
      sentContexts: [],
    };
  }

  const body: SyncPushRequest = {
    ...(accountEpoch > 0 ? { accountEpoch } : {}),
    cursor,
    ...(preferenceBody ? { preferences: preferenceBody } : {}),
    deletions: deletionRows.map((row) => ({
      kind: row.kind,
      id: row.id,
      deletedAt: toIso(row.deleted_at),
    })),
    texts: sentTexts.map((row) => ({
      id: row.id,
      title: row.title,
      language: row.language,
      languageLabel: row.languageLabel,
      content: row.content,
      createdAt: toIso(row.created_at),
      updatedAt: toIso(row.updated_at ?? row.created_at),
      baseRev: row.base_rev ?? 0,
    })),
    lookups: sentLookups.map((row) => ({
      id: row.id,
      language: row.language,
      edition: row.edition,
      surface: row.surface,
      sentence: row.sentence,
      lemma: row.lemma,
      status: row.status,
      lookedUpAt: toIso(row.looked_up_at),
      baseRev: row.base_rev ?? 0,
      ...(row.chain && row.chain.length > 0 ? { chain: row.chain } : {}),
    })),
    contexts: sentContexts.map((row) => ({
      id: row.id,
      language: row.language,
      lemma: row.lemma,
      sentence: row.sentence,
      createdAt: toIso(row.created_at),
      baseRev: row.base_rev ?? 0,
    })),
  };

  const result = await fetchSyncTransport(
    "/api/sync",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
    {
      action: "upload",
      retry: transport.retry,
      stillCurrent: transport.stillCurrent,
    },
  );
  if (!result.ok) return { failure: result.failure };
  let payload: SyncPushResponse;
  try {
    payload = (await result.response.json()) as SyncPushResponse;
  } catch {
    logTransportFailure("upload", "http");
    return { failure: "http" };
  }
  if (!Array.isArray(payload.rejected)) payload.rejected = [];
  if (!Array.isArray(payload.forked)) payload.forked = [];
  if (!payload.suppressed) {
    payload.suppressed = { texts: [], lookups: [], contexts: [] };
  }
  if (!payload.accepted.deletions) payload.accepted.deletions = [];
  return { payload, sentTexts, sentLookups, sentContexts };
}

async function fetchSyncSlice(
  since: number,
  fullPull: boolean,
  transport: TransportOpts,
): Promise<{ remote: SyncPullResponse } | { failure: TransportFailure }> {
  const query = syncSliceQuery(since, fullPull);
  const result = await fetchSyncTransport(
    query ? `/api/sync?${query}` : "/api/sync",
    undefined,
    {
      action: "download",
      retry: transport.retry,
      stillCurrent: transport.stillCurrent,
    },
  );
  if (!result.ok) return { failure: result.failure };
  let payload: SyncPullResponse;
  try {
    payload = (await result.response.json()) as SyncPullResponse;
  } catch {
    logTransportFailure("download", "http");
    return { failure: "http" };
  }
  if (
    typeof payload?.cursor !== "number" ||
    typeof payload?.done !== "boolean" ||
    !Array.isArray(payload.texts) ||
    !Array.isArray(payload.lookups) ||
    !Array.isArray(payload.contexts)
  ) {
    logTransportFailure("download", "http");
    return { failure: "http" };
  }
  if (!Array.isArray(payload.deletions)) payload.deletions = [];
  return { remote: payload };
}

async function pullDeltaUntilDone(
  db: GlossamerDB,
  stillCurrent: () => boolean,
  transport: TransportOpts,
  onAccountTexts?: () => void,
): Promise<{
  ok: boolean;
  accountEpoch: number;
  cursor: number;
  pulled: { texts: number; lookups: number; contexts: number };
  failure?: TransportFailure;
}> {
  const meta = await readSyncMeta(db);
  let since = meta.last_pulled_rev;
  let fullPull = since === 0;
  let accountEpoch = meta.account_epoch;
  let pulled = { texts: 0, lookups: 0, contexts: 0 };

  for (let i = 0; i < 10_000; i += 1) {
    if (!stillCurrent()) throw new SyncAborted();
    const slice = await fetchSyncSlice(since, fullPull, transport);
    if (!stillCurrent()) throw new SyncAborted();
    if ("failure" in slice) {
      return {
        ok: false,
        accountEpoch,
        cursor: since,
        pulled,
        failure: slice.failure,
      };
    }
    const remote = slice.remote;

    if (accountEpoch > 0 && remote.accountEpoch !== accountEpoch) {
      await resetForNewAccountEpoch(db, remote.accountEpoch, stillCurrent);
      const localPrefs = readPreferences();
      if (!localPrefs.dirty && !remote.preferences) {
        resetPreferences();
      }
      accountEpoch = remote.accountEpoch;
      if (since > 0) {
        since = 0;
        fullPull = true;
        continue;
      }
    } else if (remote.resyncRequired) {
      if (since === 0) {
        return { ok: false, accountEpoch, cursor: since, pulled };
      }
      await resetForCompactedPull(db, remote.accountEpoch, stillCurrent);
      accountEpoch = remote.accountEpoch;
      since = 0;
      fullPull = true;
      continue;
    } else if (accountEpoch === 0) {
      accountEpoch = remote.accountEpoch;
    }

    const localPrefs = readPreferences();
    if (!localPrefs.dirty && !remote.preferences && since === 0) {
      resetPreferences();
    } else {
      writePreferenceRecord(
        reconcilePull(localPrefs, serverPreferences(remote.preferences)),
      );
    }

    if (remote.texts.length > 0) onAccountTexts?.();

    const step = advanceRevCursor(since, remote.cursor, remote.done);
    if (step.status === "stuck") {
      return { ok: false, accountEpoch, cursor: since, pulled };
    }

    const nowIso = new Date().toISOString();
    const slicePulled = await applyDeltaPullSlice(
      db,
      {
        accountEpoch,
        cursor: step.cursor,
        syncedAt: nowIso,
        texts: remote.texts,
        lookups: remote.lookups,
        contexts: remote.contexts,
        deletions: remote.deletions,
      },
      stillCurrent,
    );
    pulled = {
      texts: pulled.texts + slicePulled.texts,
      lookups: pulled.lookups + slicePulled.lookups,
      contexts: pulled.contexts + slicePulled.contexts,
    };
    since = step.cursor;

    if (step.status === "done") {
      return { ok: true, accountEpoch, cursor: since, pulled };
    }
  }

  return { ok: false, accountEpoch, cursor: since, pulled };
}

/**
 * Exchange rows with the server while signed in:
 * 1. Pull delta slices since `last_pulled_rev` (or reset if `accountEpoch` changed).
 * 2. Disambiguate colliding local titles.
 * 3. Push dirty rows, deletions, and preferences in batches.
 */
export async function runAccountSync(
  db: GlossamerDB,
  epoch: number,
  onAccountTexts?: () => void,
  options?: SyncRunOptions,
): Promise<SyncResult> {
  const stillCurrent = () => syncGates(epoch).apply;
  const transport: TransportOpts = {
    retry: options?.retryTransient === true,
    stillCurrent,
  };
  try {
    let pullFailed = false;
    let pullFailure: TransportFailure | undefined;
    let pulled = { texts: 0, lookups: 0, contexts: 0 };
    let accountEpoch = 0;
    let cursor = 0;

    try {
      const pullResult = await pullDeltaUntilDone(
        db,
        stillCurrent,
        transport,
        onAccountTexts,
      );
      pulled = pullResult.pulled;
      accountEpoch = pullResult.accountEpoch;
      cursor = pullResult.cursor;
      if (!pullResult.ok) {
        pullFailed = true;
        pullFailure = pullResult.failure;
      }
    } catch (error) {
      if (error instanceof SyncAborted) throw error;
      pullFailed = true;
      const meta = await readSyncMeta(db);
      accountEpoch = meta.account_epoch;
      cursor = meta.last_pulled_rev;
    }

    if (!stillCurrent()) return abortedResult();
    await disambiguateTextTitles(db, stillCurrent);

    const pushed = { texts: 0, lookups: 0, contexts: 0 };
    const forkedIds = new Map<string, string>();
    let limitMessage: string | undefined;
    let parkedMessage: string | undefined;
    let sentPreferences: LocalPreferences | null = null;
    let more = false;
    let needsFollowUpPull = false;

    for (let round = 0; round < 20; round += 1) {
      if (!syncGates(epoch).push) return abortedResult();
      const prefsNow = readPreferences();
      const sendPreferences = prefsNow.dirty && !sentPreferences;
      if (sendPreferences) sentPreferences = prefsNow;

      const batch = await pushBatch(
        db,
        sendPreferences ? prefsNow : null,
        accountEpoch,
        cursor,
        transport,
      );
      if (!syncGates(epoch).push) return abortedResult();
      if ("failure" in batch) {
        return {
          ok: false,
          pulled,
          pushed,
          ...(forkedIds.size > 0 ? { forkedIds } : {}),
          pullFailed,
          error: transportMessage("upload", batch.failure),
        };
      }

      const pushResult = batch.payload;

      // Another device cleared or imported into the account between pull and push.
      if (pushResult.epochMismatch) {
        needsFollowUpPull = true;
        break;
      }

      if (pushResult.rejected.length > 0 && (!limitMessage || !parkedMessage)) {
        const labels = new Map<string, string>();
        for (const item of pushResult.rejected) {
          labels.set(item.id, await rejectionLabel(db, item.kind, item.id));
        }
        const notice = rejectionNotice(pushResult.rejected, labels);
        if (notice.limitMessage && !limitMessage) {
          limitMessage = notice.limitMessage;
        }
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

      const [, , , roundForked] = await Promise.all([
        markTextsSynced(db, batch.sentTexts, pushResult.accepted.texts, at),
        markLookupsSynced(
          db,
          batch.sentLookups,
          pushResult.accepted.lookups,
          at,
        ),
        markContextsSynced(db, pushResult.accepted.contexts, at),
        applyForkedTexts(db, pushResult.forked, at),
        markDeletionsSynced(db, pushResult.accepted.deletions ?? [], at),
        suppressTombstonedIds(
          db,
          pushResult.suppressed ?? { texts: [], lookups: [], contexts: [] },
          at,
        ),
        parkSyncRejections(db, pushResult.rejected),
      ]);

      for (const [oldId, newId] of roundForked) {
        forkedIds.set(oldId, newId);
      }

      pushed.texts +=
        pushResult.accepted.texts.length + pushResult.forked.length;
      pushed.lookups += pushResult.accepted.lookups.length;
      pushed.contexts += pushResult.accepted.contexts.length;

      if (!pullFailed && pushResult.canAdvanceCursor) {
        accountEpoch = pushResult.accountEpoch;
        cursor = pushResult.cursor;
        await writeSyncMeta(db, accountEpoch, cursor);
      } else if (!pullFailed && pushResult.cursor > cursor) {
        needsFollowUpPull = true;
      }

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
        pushResult.forked.length > 0 ||
        suppressed.texts.length +
          suppressed.lookups.length +
          suppressed.contexts.length >
          0 ||
        pushResult.rejected.length > 0;

      const stillPending =
        (await listUnsyncedTexts(db, 1)).length +
        (await listUnsyncedLookups(db, 1)).length +
        (await listUnsyncedContexts(db, 1)).length +
        (await listUnsyncedDeletions(db, 1)).length;

      if (!syncRoundContinues(progressed, stillPending)) break;
      more = round === 19;
    }

    if (needsFollowUpPull && stillCurrent()) {
      try {
        const extraPull = await pullDeltaUntilDone(
          db,
          stillCurrent,
          transport,
          onAccountTexts,
        );
        pulled = {
          texts: pulled.texts + extraPull.pulled.texts,
          lookups: pulled.lookups + extraPull.pulled.lookups,
          contexts: pulled.contexts + extraPull.pulled.contexts,
        };
        if (!extraPull.ok) {
          pullFailed = true;
          pullFailure = extraPull.failure ?? pullFailure;
        }
        else await disambiguateTextTitles(db, stillCurrent);
      } catch (error) {
        if (error instanceof SyncAborted) throw error;
        pullFailed = true;
      }
    }

    if (limitMessage) {
      return {
        ok: false,
        pulled,
        pushed,
        ...(forkedIds.size > 0 ? { forkedIds } : {}),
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
      ...(forkedIds.size > 0 ? { forkedIds } : {}),
      pullFailed,
      more,
      ...(parkedMessage ? { parkedNote: parkedMessage } : {}),
      ...(pullFailed && !parkedMessage
        ? { error: downloadFailureNote(pullFailure) }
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
  options?: SyncRunOptions,
): Promise<SyncResult> {
  let result = await runAccountSync(db, epoch, onAccountTexts, options);
  const allForked = new Map<string, string>(result.forkedIds ?? []);
  for (let pass = 1; pass < MAX_SYNC_PASSES; pass += 1) {
    if (!result.more || !result.ok || result.aborted) break;
    if (!syncGates(epoch).push) {
      return {
        ...result,
        ...(allForked.size > 0 ? { forkedIds: allForked } : {}),
        aborted: true,
        more: false,
      };
    }
    result = await runAccountSync(db, epoch, onAccountTexts, options);
    if (result.forkedIds) {
      for (const [oldId, newId] of result.forkedIds) {
        allForked.set(oldId, newId);
      }
    }
  }
  return {
    ...result,
    ...(allForked.size > 0 ? { forkedIds: allForked } : {}),
  };
}
