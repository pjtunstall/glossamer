import { getDb, getGuestDb } from "./schema";
import { allocateUniqueTitle, disambiguateTextTitles } from "./titles";
import type { ContextRow, LookupRow, TextRow } from "./types";

export type GuestDataCounts = {
  texts: number;
  lookups: number;
  contexts: number;
};

export async function countGuestData(): Promise<GuestDataCounts> {
  const db = getGuestDb();
  const [texts, lookups, contexts] = await Promise.all([
    db.texts.count(),
    db.lookups.count(),
    db.contexts.count(),
  ]);
  return { texts, lookups, contexts };
}

export async function guestHasData(): Promise<boolean> {
  const counts = await countGuestData();
  return counts.texts + counts.lookups + counts.contexts > 0;
}

/**
 * Copy guest texts/lookups/contexts into the active (user) DB.
 * Existing ids are left alone. Titles that collide get a serial suffix.
 * Then clear those stores in the guest DB.
 * Definitions stay in the guest DB (rebuildable).
 */
export async function mergeGuestIntoActiveDb(): Promise<GuestDataCounts> {
  const guest = getGuestDb();
  const user = getDb();
  if (guest === user) {
    throw new Error("Cannot merge guest data while using the guest database.");
  }

  const [guestTexts, guestLookups, guestContexts, existingUserTexts] =
    await Promise.all([
      guest.texts.toArray(),
      guest.lookups.toArray(),
      guest.contexts.toArray(),
      user.texts.toArray(),
    ]);

  const taken = new Set<string>();
  for (const row of existingUserTexts) {
    // Reserve existing titles (empties count as "Untitled {language}").
    allocateUniqueTitle(row.title, taken, row.languageLabel);
  }

  let texts = 0;
  let lookups = 0;
  let contexts = 0;

  await user.transaction(
    "rw",
    user.texts,
    user.lookups,
    user.contexts,
    async () => {
      for (const row of guestTexts) {
        const existing = await user.texts.get(row.id);
        if (existing) continue;
        const next: TextRow = {
          ...row,
          title: allocateUniqueTitle(row.title, taken, row.languageLabel),
          synced_at: "",
        };
        await user.texts.put(next);
        texts += 1;
      }
      for (const row of guestLookups) {
        const existing = await user.lookups.get(row.id);
        if (existing) continue;
        const next: LookupRow = { ...row, synced_at: "" };
        await user.lookups.put(next);
        lookups += 1;
      }
      for (const row of guestContexts) {
        const existing = await user.contexts.get(row.id);
        if (existing) continue;
        const next: ContextRow = { ...row, synced_at: "" };
        await user.contexts.put(next);
        contexts += 1;
      }
    },
  );

  await guest.transaction(
    "rw",
    guest.texts,
    guest.lookups,
    guest.contexts,
    async () => {
      await Promise.all([
        guest.texts.clear(),
        guest.lookups.clear(),
        guest.contexts.clear(),
      ]);
    },
  );

  // Fix any empty / duplicate titles already on the account side.
  await disambiguateTextTitles();

  return { texts, lookups, contexts };
}
