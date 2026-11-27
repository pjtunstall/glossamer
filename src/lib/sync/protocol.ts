import { allocateUniqueTitle } from "@/lib/db/titles";
import { isValidId } from "@/lib/validateLimits";

export type RowKind = "text" | "lookup" | "context";

export type TombstoneRef = {
  kind: RowKind;
  id: string;
};

export type TitleRow = {
  id: string;
  title: string;
  languageLabel: string;
  created_at: number;
  synced: boolean;
  titleDirty: boolean;
};

function byCreatedThenId(a: TitleRow, b: TitleRow): number {
  if (a.created_at !== b.created_at) return a.created_at - b.created_at;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export function tombstoneIdSet(
  tombstones: readonly TombstoneRef[],
  kind: RowKind,
): Set<string> {
  return new Set(
    tombstones.filter((row) => row.kind === kind).map((row) => row.id),
  );
}

/** A create for an id that is already tombstoned is not pushed. */
export function withoutTombstoned<T extends { id: string }>(
  rows: readonly T[],
  dead: ReadonlySet<string>,
): T[] {
  return rows.filter((row) => !dead.has(row.id));
}

/**
 * Pull inserts ids that are missing locally and not tombstoned.
 * A snapshot taken before the delete does not put the row back.
 */
export function rowsMissingLocally<T extends { id: string }>(
  remote: readonly T[],
  localIds: ReadonlySet<string>,
  dead: ReadonlySet<string>,
): T[] {
  return remote.filter((row) => !localIds.has(row.id) && !dead.has(row.id));
}

/** The tombstone wins. A later insert of that id is not stored. */
export function insertAgainstTombstone(
  id: string,
  dead: ReadonlySet<string>,
): "insert" | "suppress" {
  return dead.has(id) ? "suppress" : "insert";
}

export function titleAfterPull(
  localTitle: string,
  titleDirty: boolean,
  serverTitle: string,
): { title: string; titleDirty: boolean } {
  if (titleDirty) return { title: localTitle, titleDirty: true };
  return { title: serverTitle, titleDirty: false };
}

/** Already-synced rows with a local title edit. Content is not part of this. */
export function titleUpdatesToPush(
  rows: readonly TitleRow[],
): { id: string; title: string }[] {
  return rows
    .filter((row) => row.synced && row.titleDirty)
    .map((row) => ({ id: row.id, title: row.title }));
}

/**
 * Unique titles. Synced rows keep their names first. Order is created_at, then id,
 * so two devices with the same rows rename the same one. A rename sets titleDirty
 * and does not pretend the row was never synced.
 */
export function planTitleEdits(rows: readonly TitleRow[]): TitleRow[] {
  const synced = rows.filter((row) => row.synced).sort(byCreatedThenId);
  const unsynced = rows.filter((row) => !row.synced).sort(byCreatedThenId);
  const taken = new Set<string>();
  const planned: TitleRow[] = [];
  for (const row of [...synced, ...unsynced]) {
    const title = allocateUniqueTitle(row.title, taken, row.languageLabel);
    planned.push({
      ...row,
      title,
      titleDirty: row.titleDirty || title !== row.title,
    });
  }
  return planned;
}

/** Server ids of this kind that the file does not keep. */
export function tombstonesForImport(
  kind: RowKind,
  serverIds: readonly string[],
  fileIds: Iterable<string>,
): TombstoneRef[] {
  const keep = new Set(fileIds);
  return serverIds
    .filter((id) => !keep.has(id))
    .map((id) => ({ kind, id }));
}

/** Title is not compared. A title change travels as a title update. */
export function sameTextInsert(
  existing: { language: string; languageLabel: string; content: string },
  incoming: { language: string; languageLabel: string; content: string },
): boolean {
  return (
    existing.language === incoming.language &&
    existing.languageLabel === incoming.languageLabel &&
    existing.content === incoming.content
  );
}

export function sameChain(
  existing: readonly string[] | null | undefined,
  incoming: readonly string[] | null | undefined,
): boolean {
  const left = existing ?? [];
  const right = incoming ?? [];
  if (left.length !== right.length) return false;
  for (let i = 0; i < left.length; i += 1) {
    if (left[i] !== right[i]) return false;
  }
  return true;
}

export function sameLookupInsert(
  existing: {
    language: string;
    edition: string;
    surface: string;
    sentence: string;
    lemma: string | null;
    status: string;
    chain?: readonly string[] | null;
  },
  incoming: {
    language: string;
    edition: string;
    surface: string;
    sentence: string;
    lemma: string | null;
    status: string;
    chain?: readonly string[] | null;
  },
): boolean {
  return sameLookupBody(existing, incoming) && sameChain(existing.chain, incoming.chain);
}

export function sameTextBody(
  a: { content: string },
  b: { content: string },
): boolean {
  return a.content === b.content;
}

export function sameLookupBody(
  a: {
    language: string;
    edition: string;
    surface: string;
    sentence: string;
    lemma: string | null;
    status: string;
  },
  b: {
    language: string;
    edition: string;
    surface: string;
    sentence: string;
    lemma: string | null;
    status: string;
  },
): boolean {
  return (
    a.language === b.language &&
    a.edition === b.edition &&
    a.surface === b.surface &&
    a.sentence === b.sentence &&
    a.lemma === b.lemma &&
    a.status === b.status
  );
}

export function sameContextBody(
  a: { language: string; lemma: string; sentence: string },
  b: { language: string; lemma: string; sentence: string },
): boolean {
  return (
    a.language === b.language &&
    a.lemma === b.lemma &&
    a.sentence === b.sentence
  );
}

export type GuestDecision<T> =
  | { action: "copy"; row: T }
  | { action: "skip" }
  | { action: "reassign"; row: T };

/**
 * Same id and same body: skip. Same id and a different body: keep the guest
 * row under a new id. The caller clears a guest row only after copy, skip,
 * or reassign — never after dropping a different body.
 */
export function decideGuestRow<T extends { id: string }>(
  guest: T,
  existing: T | undefined,
  sameBody: (a: T, b: T) => boolean,
  takenIds: Set<string>,
  mintId: () => string,
): GuestDecision<T> {
  if (!existing) {
    takenIds.add(guest.id);
    return { action: "copy", row: guest };
  }
  if (sameBody(guest, existing)) return { action: "skip" };
  let id = mintId();
  while (takenIds.has(id)) id = mintId();
  takenIds.add(id);
  return { action: "reassign", row: { ...guest, id } };
}

export function syncDeleteRequest(
  kind: string | null,
  id: string | null,
):
  | { ok: true; kind: "text" | "lookup"; id: string }
  | { ok: false; status: 400; error: string } {
  const trimmedId = id?.trim() ?? "";
  if (!isValidId(trimmedId)) {
    return { ok: false, status: 400, error: "Missing id" };
  }
  const trimmedKind = kind?.trim() || "text";
  if (trimmedKind !== "text" && trimmedKind !== "lookup") {
    return { ok: false, status: 400, error: "Invalid kind" };
  }
  return { ok: true, kind: trimmedKind, id: trimmedId };
}

function addValidId(ids: Set<string>, value: unknown): void {
  if (isValidId(value)) ids.add(value);
}

/** Ids in this push that a tombstone could suppress. Invalid ids are omitted. */
export function tombstoneIdsForPush(body: {
  deletions?: readonly { id?: unknown }[] | null;
  texts?: readonly { id?: unknown }[] | null;
  lookups?: readonly { id?: unknown }[] | null;
  contexts?: readonly { id?: unknown }[] | null;
  lookupUpdates?: readonly { id?: unknown }[] | null;
  titleUpdates?: readonly { id?: unknown }[] | null;
  textReplacements?:
    | readonly { oldId?: unknown; text?: { id?: unknown } | null }[]
    | null;
}): string[] {
  const ids = new Set<string>();
  for (const list of [
    body.deletions,
    body.texts,
    body.lookups,
    body.contexts,
    body.lookupUpdates,
    body.titleUpdates,
  ]) {
    for (const row of list ?? []) addValidId(ids, row?.id);
  }
  for (const row of body.textReplacements ?? []) {
    addValidId(ids, row?.oldId);
    addValidId(ids, row?.text?.id);
  }
  return [...ids];
}
