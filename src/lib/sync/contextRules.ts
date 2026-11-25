/** One context row per language, lemma, and sentence. */

export type ContextIdentity = {
  id: string;
  language: string;
  lemma: string;
  sentence: string;
  createdAt: number;
};

export type LookupSentence = {
  id: string;
  language: string;
  lemma: string | null;
  sentence: string;
};

export type SettledContext = {
  droppedId: string;
  canonicalId: string;
};

export function contextKey(row: {
  language: string;
  lemma: string;
  sentence: string;
}): string {
  return `${row.language}\0${row.lemma}\0${row.sentence}`;
}

function older(a: ContextIdentity, b: ContextIdentity): boolean {
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt;
  return a.id < b.id;
}

/** Keep the oldest row for each sentence. Ties break on id, so two devices agree. */
export function canonicalContexts<T extends ContextIdentity>(
  rows: readonly T[],
): T[] {
  const best = new Map<string, T>();
  for (const row of rows) {
    const key = contextKey(row);
    const current = best.get(key);
    if (!current || older(row, current)) best.set(key, row);
  }
  return [...best.values()];
}

/**
 * Context ids to delete with a history row. Only the last lookup in that
 * language that used the lemma and sentence takes the context with it.
 */
export function orphanedContextIds(
  lookups: readonly LookupSentence[],
  contexts: readonly ContextIdentity[],
  deletedLookupId: string,
): string[] {
  const removed = lookups.find((row) => row.id === deletedLookupId);
  if (!removed?.lemma || !removed.sentence) return [];
  const stillUsed = lookups.some(
    (row) =>
      row.id !== deletedLookupId &&
      row.language === removed.language &&
      row.lemma === removed.lemma &&
      row.sentence === removed.sentence,
  );
  if (stillUsed) return [];
  return contexts
    .filter(
      (row) =>
        row.language === removed.language &&
        row.lemma === removed.lemma &&
        row.sentence === removed.sentence,
    )
    .map((row) => row.id);
}

/**
 * The server already stored this sentence under another id. Drop the local
 * duplicate and keep the server id, marked synced.
 */
export function applyContextSettlement<
  T extends ContextIdentity & { synced?: boolean },
>(
  local: readonly T[],
  settlement: SettledContext,
): { rows: T[]; dropIds: string[] } {
  if (settlement.droppedId === settlement.canonicalId) {
    return { rows: [...local], dropIds: [] };
  }
  const dropped = local.find((row) => row.id === settlement.droppedId);
  if (!dropped) return { rows: [...local], dropIds: [] };
  const rest = local.filter((row) => row.id !== settlement.droppedId);
  const canonical = rest.find((row) => row.id === settlement.canonicalId);
  if (canonical) {
    return {
      rows: rest.map((row) =>
        row.id === settlement.canonicalId ? { ...row, synced: true } : row,
      ),
      dropIds: [settlement.droppedId],
    };
  }
  return {
    rows: [...rest, { ...dropped, id: settlement.canonicalId, synced: true }],
    dropIds: [settlement.droppedId],
  };
}

/** A guest sentence that is already stored is not copied again. */
export function guestContextAction(
  guest: { language: string; lemma: string; sentence: string },
  stored: readonly { language: string; lemma: string; sentence: string }[],
): "copy" | "skip" {
  const key = contextKey(guest);
  return stored.some((row) => contextKey(row) === key) ? "skip" : "copy";
}

export type PushRow = {
  id: string;
  synced: boolean;
  syncError?: string;
};

export function isActionableLimit(code: string): boolean {
  return (
    code === "texts_quota" ||
    code === "text_too_long" ||
    code === "lookups_cap" ||
    code === "contexts_cap"
  );
}

export function parkRejections<T extends { id: string }>(
  rows: readonly T[],
  rejected: readonly { id: string; code: string }[],
): (T & { syncError?: string })[] {
  const codes = new Map(rejected.map((row) => [row.id, row.code]));
  return rows.map((row) => {
    const code = codes.get(row.id);
    return code ? { ...row, syncError: code } : { ...row };
  });
}

/** Unsynced rows that are not parked. Parked rows stay out of the next batch. */
export function idsToPush(rows: readonly PushRow[], limit: number): string[] {
  return rows
    .filter((row) => !row.synced && !row.syncError)
    .slice(0, limit)
    .map((row) => row.id);
}

/** Continue only when this round moved something and more rows can still be sent. */
export function syncRoundContinues(progressed: boolean, pending: number): boolean {
  return progressed && pending > 0;
}

export function rejectionNotice(
  rejected: readonly { id: string; code: string; message: string }[],
  labels: ReadonlyMap<string, string>,
): { limitMessage: string | null; parkedMessage: string | null } {
  const limit = rejected.find((row) => isActionableLimit(row.code));
  const parked = rejected.filter((row) => !isActionableLimit(row.code));
  const name = (id: string) => labels.get(id) || "that item";
  let parkedMessage: string | null = null;
  if (parked.length === 1) {
    parkedMessage = `Could not save "${name(parked[0]!.id)}". It stays on this device until you delete it or try again.`;
  } else if (parked.length > 1) {
    parkedMessage = `Could not save ${parked.length} items, including "${name(parked[0]!.id)}". They stay on this device until you delete them or try again.`;
  }
  return {
    limitMessage: limit ? `${name(limit.id)}: ${limit.message}` : null,
    parkedMessage,
  };
}
