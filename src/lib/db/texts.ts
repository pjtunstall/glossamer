import { MAX_TEXT_CHARS, MAX_TEXTS_MB, MAX_TITLE_CHARS } from "@/lib/config";
import { getDb } from "./schema";
import type { TextRow } from "./types";

const BYTES_PER_MB = 1024 * 1024;

export function truncateTitle(title: string): string {
  return title.slice(0, MAX_TITLE_CHARS);
}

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
): Promise<{ ok: true } | { ok: false; error: SaveTextError }> {
  const normalised: TextRow = {
    ...text,
    title: truncateTitle(text.title),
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

  await getDb().texts.put(normalised);
  return { ok: true };
}

export async function deleteText(id: string): Promise<void> {
  await getDb().texts.delete(id);
}
