import { MAX_TITLE_CHARS } from "@/lib/config";
import { charLength, truncateChars } from "@/lib/charLength";
import { getDb } from "./schema";
import type { TextRow } from "./types";

export function truncateTitle(title: string): string {
  return truncateChars(title, MAX_TITLE_CHARS);
}

/** Default title when the user leaves the field blank: "Untitled {language}". */
export function defaultUntitledTitle(languageLabel: string): string {
  const label = languageLabel.trim() || "text";
  return truncateTitle(`Untitled ${label}`);
}

/** Trim and truncate; empty becomes {@link defaultUntitledTitle}. */
export function normalizeTitle(raw: string, languageLabel = ""): string {
  const trimmed = truncateTitle(raw.trim());
  return trimmed || defaultUntitledTitle(languageLabel);
}

/**
 * Pick a title not already in `taken`, appending " 2", " 3", … on collision.
 * Empty `desired` becomes "Untitled {languageLabel}". Adds the result to `taken`.
 */
export function allocateUniqueTitle(
  desired: string,
  taken: Set<string>,
  languageLabel = "",
): string {
  const base = normalizeTitle(desired, languageLabel);
  if (!taken.has(base)) {
    taken.add(base);
    return base;
  }

  for (let n = 2; n < 10_000; n += 1) {
    const suffix = ` ${n}`;
    const candidate = truncateTitle(
      `${truncateChars(base, Math.max(0, MAX_TITLE_CHARS - charLength(suffix)))}${suffix}`,
    );
    if (!taken.has(candidate)) {
      taken.add(candidate);
      return candidate;
    }
  }

  const fallback = truncateTitle(`${base} ${Date.now()}`);
  taken.add(fallback);
  return fallback;
}

/**
 * Ensure every local text has a non-empty, unique title.
 * Synced rows are assigned first (so remotes keep their names when possible);
 * unsynced locals that collide get a serial suffix and stay unsynced if renamed.
 */
export async function disambiguateTextTitles(): Promise<number> {
  const db = getDb();
  const all = await db.texts.orderBy("created_at").toArray();
  const synced = all.filter((row) => Boolean(row.synced_at));
  const unsynced = all.filter((row) => !row.synced_at);

  const taken = new Set<string>();
  let updated = 0;

  async function assign(row: TextRow): Promise<void> {
    const next = allocateUniqueTitle(row.title, taken, row.languageLabel);
    if (next === row.title) return;
    const patched: TextRow = {
      ...row,
      title: next,
      // Clear synced_at so this row is eligible to push again. The sync
      // API uses insert-or-ignore, so an already-synced id will not get
      // the new title on the server — local and account may diverge.
      synced_at: "",
    };
    await db.texts.put(patched);
    updated += 1;
  }

  for (const row of synced) await assign(row);
  for (const row of unsynced) await assign(row);

  return updated;
}
