import type { LookupCursor, LookupItem, LookupPage } from "@/lib/store/types";

/**
 * Oldest first. `looked_up_at` ascending, then `id` ascending.
 * ASCII ids match Postgres `COLLATE "C"`.
 */
export function compareLookupKeys(
  a: Pick<LookupItem, "looked_up_at" | "id">,
  b: Pick<LookupItem, "looked_up_at" | "id">,
): number {
  if (a.looked_up_at !== b.looked_up_at) return a.looked_up_at - b.looked_up_at;
  if (a.id < b.id) return -1;
  if (a.id > b.id) return 1;
  return 0;
}

/**
 * `rows` is newest first and may include one extra row past the page.
 * `next` is the last row on this page when that extra row is present.
 */
export function lookupPageFromNewest(
  rows: readonly LookupItem[],
  pageSize: number,
): LookupPage {
  const lookups = rows.slice(0, pageSize);
  const last = lookups[lookups.length - 1];
  const hasMore = rows.length > pageSize && last !== undefined;
  return {
    lookups,
    next: hasMore
      ? { looked_up_at: last.looked_up_at, id: last.id }
      : null,
  };
}

/**
 * True when `page` is already the start of `shown`.
 * Older rows in `shown` can stay while `page.next` is set.
 * A page with no `next` is the whole history, so extra rows do not match.
 */
export function newestHistoryMatches(
  shown: readonly LookupItem[],
  page: LookupPage,
): boolean {
  const fetched = page.lookups;
  if (page.next === null) {
    if (shown.length !== fetched.length) return false;
  } else if (shown.length < fetched.length) {
    return false;
  }
  for (let i = 0; i < fetched.length; i++) {
    const current = shown[i];
    const incoming = fetched[i];
    if (
      !current ||
      !incoming ||
      current.id !== incoming.id ||
      current.surface !== incoming.surface ||
      current.lemma !== incoming.lemma ||
      current.status !== incoming.status
    ) {
      return false;
    }
  }
  return true;
}

export function isLookupCursor(value: unknown): value is LookupCursor {
  if (!value || typeof value !== "object") return false;
  const cursor = value as { looked_up_at?: unknown; id?: unknown };
  return (
    typeof cursor.looked_up_at === "number" &&
    Number.isSafeInteger(cursor.looked_up_at) &&
    cursor.looked_up_at >= 0 &&
    typeof cursor.id === "string" &&
    cursor.id.length > 0
  );
}
