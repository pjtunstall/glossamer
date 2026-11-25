import { MAX_TEXTS_BYTES } from "@/lib/config";
import {
  contentTooLong,
  estimateTextBytes,
  quotaWouldExceed,
} from "@/lib/validateLimits";
import { getDb } from "./schema";
import { allocateUniqueTitle, normalizeTitle, truncateTitle } from "./titles";
import type { TextRow } from "./types";

export { truncateTitle };

function textBytes(text: TextRow): number {
  return estimateTextBytes({
    title: text.title,
    language: text.language,
    languageLabel: text.languageLabel,
    content: text.content,
  });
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
  | { kind: "too_long"; length: number; message: string }
  | { kind: "quota"; wouldBytes: number; maxBytes: number; message: string };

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

  const tooLong = contentTooLong(normalised.content);
  if (tooLong) {
    return {
      ok: false,
      error: {
        kind: "too_long",
        length: normalised.content.length,
        message: tooLong.message,
      },
    };
  }

  const wouldBytes = await totalTextsBytes(normalised, normalised.id);
  const quota = quotaWouldExceed(wouldBytes);
  if (quota) {
    return {
      ok: false,
      error: {
        kind: "quota",
        wouldBytes,
        maxBytes: MAX_TEXTS_BYTES,
        message: quota.message,
      },
    };
  }

  await db.texts.put(normalised);
  return { ok: true, text: normalised };
}

export async function deleteText(id: string): Promise<void> {
  await getDb().texts.delete(id);
}
