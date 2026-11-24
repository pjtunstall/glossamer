import { MAX_TEXT_CHARS, MAX_TEXTS_MB } from "@/lib/config";
import { getDb } from "./schema";
import { allocateUniqueTitle, normalizeTitle, truncateTitle } from "./titles";
import type { TextRow } from "./types";

export { truncateTitle };

const BYTES_PER_MB = 1024 * 1024;

function textBytes(text: TextRow): number {
  // UTF-16-ish estimate is fine for a soft quota.
  return (
    text.title.length +
    text.language.length +
    text.languageLabel.length +
    text.content.length
  ) * 2;
}

export async function listTexts(): Promise<TextRow[]> {
  const rows = await getDb().texts.orderBy("created_at").toArray();
  return rows;
}

export async function getText(id: string): Promise<TextRow | undefined> {
  return getDb().texts.get(id);
}

export async function totalTextsBytes(
  extra?: TextRow,
  excludingId?: string,
): Promise<number> {
  const rows = await getDb().texts.toArray();
  let total = 0;
  for (const row of rows) {
    if (excludingId && row.id === excludingId) continue;
    total += textBytes(row);
  }
  if (extra) total += textBytes(extra);
  return total;
}

export type SaveTextError =
  | { kind: "too_long"; length: number }
  | { kind: "quota"; wouldBytes: number; maxBytes: number };

export async function saveText(
  text: TextRow,
): Promise<{ ok: true; text: TextRow } | { ok: false; error: SaveTextError }> {
  const db = getDb();
  const existing = await db.texts.toArray();
  const taken = new Set<string>();
  for (const row of existing) {
    if (row.id === text.id) continue;
    taken.add(normalizeTitle(row.title, row.languageLabel));
  }

  const normalised: TextRow = {
    ...text,
    title: allocateUniqueTitle(text.title, taken, text.languageLabel),
    synced_at: text.synced_at ?? "",
  };

  if (normalised.content.length > MAX_TEXT_CHARS) {
    return {
      ok: false,
      error: { kind: "too_long", length: normalised.content.length },
    };
  }

  const maxBytes = MAX_TEXTS_MB * BYTES_PER_MB;
  const wouldBytes = await totalTextsBytes(normalised, normalised.id);
  if (wouldBytes > maxBytes) {
    return {
      ok: false,
      error: { kind: "quota", wouldBytes, maxBytes },
    };
  }

  await db.texts.put(normalised);
  return { ok: true, text: normalised };
}

export async function deleteText(id: string): Promise<void> {
  await getDb().texts.delete(id);
}
