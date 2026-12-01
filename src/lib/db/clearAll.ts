import { getGuestDb, type GlossamerDB } from "./schema";

/** Wipe every store in a captured database handle. */
export async function clearActiveDatabase(db: GlossamerDB): Promise<void> {
  await db.transaction(
    "rw",
    [db.texts, db.lookups, db.contexts, db.definitions, db.deletions, db.meta],
    async () => {
      await Promise.all([
        db.texts.clear(),
        db.lookups.clear(),
        db.contexts.clear(),
        db.definitions.clear(),
        db.deletions.clear(),
        db.meta.clear(),
      ]);
    },
  );
}

/** Wipe the guest database regardless of which DB is active. */
export async function clearGuestDatabase(): Promise<void> {
  const db = getGuestDb();
  await db.transaction(
    "rw",
    [db.texts, db.lookups, db.contexts, db.definitions, db.deletions, db.meta],
    async () => {
      await Promise.all([
        db.texts.clear(),
        db.lookups.clear(),
        db.contexts.clear(),
        db.definitions.clear(),
        db.deletions.clear(),
        db.meta.clear(),
      ]);
    },
  );
}
