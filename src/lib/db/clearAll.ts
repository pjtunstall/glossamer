import { getDb, getGuestDb } from "./schema";

/** Wipe every store in the active (guest or account) database. */
export async function clearActiveDatabase(): Promise<void> {
  const db = getDb();
  await db.transaction(
    "rw",
    db.texts,
    db.lookups,
    db.contexts,
    db.definitions,
    async () => {
      await Promise.all([
        db.texts.clear(),
        db.lookups.clear(),
        db.contexts.clear(),
        db.definitions.clear(),
      ]);
    },
  );
}

/** Wipe the guest database regardless of which DB is active. */
export async function clearGuestDatabase(): Promise<void> {
  const db = getGuestDb();
  await db.transaction(
    "rw",
    db.texts,
    db.lookups,
    db.contexts,
    db.definitions,
    async () => {
      await Promise.all([
        db.texts.clear(),
        db.lookups.clear(),
        db.contexts.clear(),
        db.definitions.clear(),
      ]);
    },
  );
}
