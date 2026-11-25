import { disambiguateTextTitles } from "@/lib/db/titles";
import {
  listUnsyncedContexts,
  listUnsyncedLookups,
  listUnsyncedTexts,
  markContextsSynced,
  markLookupsSynced,
  markTextsSynced,
  putMissingRows,
} from "@/lib/db/unsynced";
import type { ContextRow, LookupRow, TextRow } from "@/lib/db/types";
import {
  readPreferences,
  updatePreferences,
  type Preferences,
} from "@/lib/preferences";
import type {
  SyncPullResponse,
  SyncPushRequest,
  SyncPushResponse,
} from "./types";

export type SyncResult = {
  ok: boolean;
  pulled: { texts: number; lookups: number; contexts: number };
  pushed: { texts: number; lookups: number; contexts: number };
  error?: string;
  /** True when the failure is a size / quota limit (always show to the user). */
  limitError?: boolean;
};

function toIso(ms: number): string {
  return new Date(ms).toISOString();
}

function fromIso(value: string): number {
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? Date.now() : ms;
}

async function pushBatch(
  prefs: Preferences,
): Promise<SyncPushResponse | null> {
  const [texts, lookups, contexts] = await Promise.all([
    listUnsyncedTexts(),
    listUnsyncedLookups(),
    listUnsyncedContexts(),
  ]);

  const body: SyncPushRequest = {
    preferences: {
      language: prefs.language,
      languageLabel: prefs.languageLabel,
      highlighting: prefs.highlighting,
    },
    texts: texts.map((row) => ({
      id: row.id,
      title: row.title,
      language: row.language,
      languageLabel: row.languageLabel,
      content: row.content,
      createdAt: toIso(row.created_at),
    })),
    lookups: lookups.map((row) => ({
      id: row.id,
      language: row.language,
      edition: row.edition,
      surface: row.surface,
      sentence: row.sentence,
      lemma: row.lemma,
      status: row.status,
      lookedUpAt: toIso(row.looked_up_at),
    })),
    contexts: contexts.map((row) => ({
      id: row.id,
      language: row.language,
      lemma: row.lemma,
      sentence: row.sentence,
      createdAt: toIso(row.created_at),
    })),
  };

  const response = await fetch("/api/sync", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) return null;
  const payload = (await response.json()) as SyncPushResponse;
  if (!Array.isArray(payload.rejected)) payload.rejected = [];
  return payload;
}

async function pullRemote(): Promise<SyncPullResponse | null> {
  const response = await fetch("/api/sync");
  if (!response.ok) return null;
  return (await response.json()) as SyncPullResponse;
}

/**
 * Exchange rows with the server while signed in.
 * Pull missing remotes first, disambiguate local titles, then push unsynced.
 */
export async function runAccountSync(): Promise<SyncResult> {
  try {
    const remote = await pullRemote();
    if (!remote) {
      return {
        ok: false,
        pulled: { texts: 0, lookups: 0, contexts: 0 },
        pushed: { texts: 0, lookups: 0, contexts: 0 },
        error: "Could not download account data.",
      };
    }

    if (remote.preferences) {
      updatePreferences({
        language: remote.preferences.language,
        languageLabel:
          remote.preferences.languageLabel || remote.preferences.language,
        highlighting: remote.preferences.highlighting,
      });
    }

    const nowIso = new Date().toISOString();
    const textRows: TextRow[] = remote.texts.map((row) => ({
      id: row.id,
      title: row.title,
      language: row.language,
      languageLabel: row.languageLabel,
      content: row.content,
      created_at: fromIso(row.createdAt),
      synced_at: nowIso,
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
    }));
    const contextRows: ContextRow[] = remote.contexts.map((row) => ({
      id: row.id,
      language: row.language,
      lemma: row.lemma,
      sentence: row.sentence,
      created_at: fromIso(row.createdAt),
      synced_at: nowIso,
    }));

    const pulled = await putMissingRows({
      texts: textRows,
      lookups: lookupRows,
      contexts: contextRows,
    });

    // Empty titles → "Untitled {language}"; colliding locals get " 2", " 3", …
    await disambiguateTextTitles();

    const pushed = { texts: 0, lookups: 0, contexts: 0 };

    let limitMessage: string | undefined;

    for (let round = 0; round < 20; round += 1) {
      const pushResult = await pushBatch(readPreferences());
      if (!pushResult) {
        return {
          ok: false,
          pulled,
          pushed,
          error: "Could not upload local changes.",
        };
      }

      if (pushResult.rejected.length > 0 && !limitMessage) {
        limitMessage = pushResult.rejected[0]!.message;
      }

      const at = pushResult.syncedAt;
      await Promise.all([
        markTextsSynced(pushResult.accepted.texts, at),
        markLookupsSynced(pushResult.accepted.lookups, at),
        markContextsSynced(pushResult.accepted.contexts, at),
      ]);
      pushed.texts += pushResult.accepted.texts.length;
      pushed.lookups += pushResult.accepted.lookups.length;
      pushed.contexts += pushResult.accepted.contexts.length;

      const more =
        pushResult.accepted.texts.length > 0 ||
        pushResult.accepted.lookups.length > 0 ||
        pushResult.accepted.contexts.length > 0;
      if (!more) break;

      const stillPending =
        (await listUnsyncedTexts(1)).length +
        (await listUnsyncedLookups(1)).length +
        (await listUnsyncedContexts(1)).length;
      if (stillPending === 0) break;
    }

    if (limitMessage) {
      return {
        ok: false,
        pulled,
        pushed,
        error: limitMessage,
        limitError: true,
      };
    }

    return { ok: true, pulled, pushed };
  } catch {
    return {
      ok: false,
      pulled: { texts: 0, lookups: 0, contexts: 0 },
      pushed: { texts: 0, lookups: 0, contexts: 0 },
      error: "Sync failed.",
    };
  }
}

/** Persist language / highlighting for a logged-in user. */
export async function pushPreferencesOnly(
  prefs: Preferences,
): Promise<boolean> {
  try {
    const response = await fetch("/api/sync", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        preferences: {
          language: prefs.language,
          languageLabel: prefs.languageLabel,
          highlighting: prefs.highlighting,
        },
      } satisfies SyncPushRequest),
    });
    return response.ok;
  } catch {
    return false;
  }
}

export async function deleteRemoteText(id: string): Promise<void> {
  try {
    await fetch(
      `/api/sync?kind=text&id=${encodeURIComponent(id)}`,
      { method: "DELETE" },
    );
  } catch {
    // Best-effort only: local delete already succeeded; no retry queue.
    // A later pull may resurrect the row if it is still on the server.
  }
}

export async function deleteRemoteLookup(id: string): Promise<void> {
  try {
    await fetch(
      `/api/sync?kind=lookup&id=${encodeURIComponent(id)}`,
      { method: "DELETE" },
    );
  } catch {
    // Best-effort only: local delete already succeeded; no retry queue.
    // A later pull may resurrect the row if it is still on the server.
  }
}
