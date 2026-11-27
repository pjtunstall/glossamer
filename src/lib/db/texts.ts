import { charLength } from "@/lib/charLength";
import { MAX_TEXTS_BYTES } from "@/lib/config";
import {
  contentTooLong,
  estimateTextBytes,
  quotaWouldExceed,
} from "@/lib/validateLimits";
import type { GlossamerDB } from "./schema";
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

export async function listTexts(db: GlossamerDB): Promise<TextRow[]> {
  const rows = await db.texts.orderBy("created_at").toArray();
  return rows;
}

export async function getText(
  db: GlossamerDB,
  id: string,
): Promise<TextRow | undefined> {
  return db.texts.get(id);
}

export async function totalTextsBytes(
  db: GlossamerDB,
  extra?: TextRow,
  excludingId?: string,
): Promise<number> {
  const rows = await db.texts.toArray();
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
  | { kind: "quota"; wouldBytes: number; maxBytes: number; message: string }
  | { kind: "missing"; message: string };

export async function saveText(
  db: GlossamerDB,
  text: TextRow,
): Promise<{ ok: true; text: TextRow } | { ok: false; error: SaveTextError }> {
  return db.transaction("rw", db.texts, async () => {
    const existing = await db.texts.toArray();
    const taken = new Set<string>();
    let wouldBytes = 0;
    for (const row of existing) {
      if (row.id === text.id) continue;
      taken.add(normalizeTitle(row.title, row.languageLabel));
      wouldBytes += textBytes(row);
    }

    const normalised: TextRow = {
      ...text,
      title: allocateUniqueTitle(text.title, taken, text.languageLabel),
      synced_at: text.synced_at ?? "",
    };

    const tooLong = contentTooLong(normalised.content);
    if (tooLong) {
      return {
        ok: false as const,
        error: {
          kind: "too_long" as const,
          length: charLength(normalised.content),
          message: tooLong.message,
        },
      };
    }

    wouldBytes += textBytes(normalised);
    const quota = quotaWouldExceed(wouldBytes);
    if (quota) {
      return {
        ok: false as const,
        error: {
          kind: "quota" as const,
          wouldBytes,
          maxBytes: MAX_TEXTS_BYTES,
          message: quota.message,
        },
      };
    }

    await db.texts.put(normalised);
    return { ok: true as const, text: normalised };
  });
}

/**
 * Replace a synced text with a new id. The old row, its tombstone, and the new
 * row commit together. Quota is checked as if the old row were already gone.
 */
export async function replaceText(
  db: GlossamerDB,
  oldId: string,
  next: {
    title: string;
    language: string;
    languageLabel: string;
    content: string;
  },
): Promise<{ ok: true; text: TextRow } | { ok: false; error: SaveTextError }> {
  return db.transaction("rw", db.texts, db.deletions, async () => {
    const existing = await db.texts.toArray();
    const old = existing.find((row) => row.id === oldId);
    if (!old) {
      return {
        ok: false as const,
        error: {
          kind: "missing" as const,
          message: "That text is no longer on this device.",
        },
      };
    }

    const taken = new Set<string>();
    let wouldBytes = 0;
    for (const row of existing) {
      if (row.id === oldId) continue;
      taken.add(normalizeTitle(row.title, row.languageLabel));
      wouldBytes += textBytes(row);
    }

    const created: TextRow = {
      id: crypto.randomUUID(),
      title: allocateUniqueTitle(next.title, taken, next.languageLabel),
      language: next.language,
      languageLabel: next.languageLabel,
      content: next.content,
      created_at: Date.now(),
      synced_at: "",
      replaces_id: oldId,
    };

    const tooLong = contentTooLong(created.content);
    if (tooLong) {
      return {
        ok: false as const,
        error: {
          kind: "too_long" as const,
          length: charLength(created.content),
          message: tooLong.message,
        },
      };
    }

    wouldBytes += textBytes(created);
    const quota = quotaWouldExceed(wouldBytes);
    if (quota) {
      return {
        ok: false as const,
        error: {
          kind: "quota" as const,
          wouldBytes,
          maxBytes: MAX_TEXTS_BYTES,
          message: quota.message,
        },
      };
    }

    await db.texts.delete(oldId);
    await db.deletions.put({
      kind: "text",
      id: oldId,
      deleted_at: Date.now(),
      synced_at: "",
    });
    await db.texts.put(created);
    return { ok: true as const, text: created };
  });
}

export async function deleteText(db: GlossamerDB, id: string): Promise<void> {
  await db.transaction("rw", db.texts, db.deletions, async () => {
    await db.texts.delete(id);
    await db.deletions.put({
      kind: "text",
      id,
      deleted_at: Date.now(),
      synced_at: "",
    });
  });
}
