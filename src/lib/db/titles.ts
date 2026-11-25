import { MAX_TITLE_CHARS } from "@/lib/config";
import { charLength, truncateChars } from "@/lib/charLength";
import type { GlossamerDB } from "./schema";
import { SyncAborted } from "@/lib/sync/abort";
import { planTitleEdits, type TitleRow } from "@/lib/sync/protocol";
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

function asTitleRow(row: TextRow): TitleRow {
  return {
    id: row.id,
    title: row.title,
    languageLabel: row.languageLabel,
    created_at: row.created_at,
    synced: Boolean(row.synced_at),
    titleDirty: row.title_dirty === true,
  };
}

/**
 * Ensure every local text has a non-empty, unique title.
 * Synced rows are assigned first (so remotes keep their names when possible).
 * A rename sets `title_dirty` and leaves `synced_at` alone, so the next push
 * updates the server title without resending the body.
 */
export async function disambiguateTextTitles(
  db: GlossamerDB,
  stillCurrent: () => boolean = () => true,
): Promise<number> {
  const all = await db.texts.toArray();
  const planned = planTitleEdits(all.map(asTitleRow));
  const byId = new Map(all.map((row) => [row.id, row]));
  let updated = 0;

  for (const next of planned) {
    if (!stillCurrent()) throw new SyncAborted();
    const prev = byId.get(next.id);
    if (!prev) continue;
    if (prev.title === next.title && (prev.title_dirty === true) === next.titleDirty) {
      continue;
    }
    await db.texts.put({
      ...prev,
      title: next.title,
      title_dirty: next.titleDirty,
    });
    updated += 1;
  }

  return updated;
}
