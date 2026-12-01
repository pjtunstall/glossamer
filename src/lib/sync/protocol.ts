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
  /** True when `synced_at` is non-empty (clean against the server). */
  synced: boolean;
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

/** A dirty row whose id is already tombstoned locally is not pushed as a live row. */
export function withoutTombstoned<T extends { id: string }>(
  rows: readonly T[],
  dead: ReadonlySet<string>,
): T[] {
  return rows.filter((row) => !dead.has(row.id));
}

/**
 * Unique titles. Clean synced rows keep their names first. Order is `created_at`,
 * then `id`, so two devices with the same rows rename the same one. A rename
 * marks the row dirty (`synced: false`) while keeping its `base_rev`.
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
      synced: row.synced && title === row.title,
    });
  }
  return planned;
}

/** Passage identity check (excluding title). */
export function sameTextBody(
  a: { language: string; languageLabel: string; content: string },
  b: { language: string; languageLabel: string; content: string },
): boolean {
  return (
    a.language === b.language &&
    a.languageLabel === b.languageLabel &&
    a.content === b.content
  );
}

export function sameTextFields(
  a: { title: string; language: string; languageLabel: string; content: string },
  b: { title: string; language: string; languageLabel: string; content: string },
): boolean {
  return a.title === b.title && sameTextBody(a, b);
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

export function sameLookupBody(
  a: {
    language: string;
    edition: string;
    surface: string;
    sentence: string;
    lemma: string | null;
    status: string;
    chain?: readonly string[] | null;
  },
  b: {
    language: string;
    edition: string;
    surface: string;
    sentence: string;
    lemma: string | null;
    status: string;
    chain?: readonly string[] | null;
  },
): boolean {
  return (
    a.language === b.language &&
    a.edition === b.edition &&
    a.surface === b.surface &&
    a.sentence === b.sentence &&
    a.lemma === b.lemma &&
    a.status === b.status &&
    sameChain(a.chain, b.chain)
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

export type TextUpsertAction =
  | { action: "noop" }
  | { action: "insert" }
  | { action: "update" }
  | { action: "suppress" }
  | { action: "fork" };

/**
 * Decide how a pushed text interacts with the server state for `(user_id, id)`:
 * - Tombstoned id: suppress unedited creates (`baseRev === 0`), fork offline edits (`baseRev > 0`).
 * - New id: insert.
 * - Existing id with identical fields: idempotent noop (accept at stored `rev`).
 * - Existing id where body + language match and only `title` changed: update title in place.
 * - Existing id where `baseRev === stored.rev`: update in place (title, language, or body).
 * - Existing id where `baseRev !== stored.rev` and body/language changed: fork under a new id.
 */
export function decideTextPush(
  incoming: {
    title: string;
    language: string;
    languageLabel: string;
    content: string;
    baseRev: number;
  },
  stored:
    | {
        title: string;
        language: string;
        languageLabel: string;
        content: string;
        rev: number;
      }
    | undefined,
  isTombstoned: boolean,
): TextUpsertAction {
  if (isTombstoned) {
    return incoming.baseRev > 0 ? { action: "fork" } : { action: "suppress" };
  }
  if (!stored) return { action: "insert" };
  if (sameTextFields(stored, incoming)) return { action: "noop" };
  if (sameTextBody(stored, incoming)) return { action: "update" };
  if (incoming.baseRev === stored.rev) return { action: "update" };
  return { action: "fork" };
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

function addValidId(ids: Set<string>, value: unknown): void {
  if (isValidId(value)) ids.add(value);
}

/** Ids in this push that a tombstone could affect. Invalid ids are omitted. */
export function tombstoneIdsForPush(body: {
  deletions?: readonly { id?: unknown }[] | null;
  texts?: readonly { id?: unknown }[] | null;
  lookups?: readonly { id?: unknown }[] | null;
  contexts?: readonly { id?: unknown }[] | null;
}): string[] {
  const ids = new Set<string>();
  for (const list of [
    body.deletions,
    body.texts,
    body.lookups,
    body.contexts,
  ]) {
    for (const row of list ?? []) addValidId(ids, row?.id);
  }
  return [...ids];
}
