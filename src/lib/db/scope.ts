import { getActiveUserId, getDb, type GlossamerDB } from "@/lib/db/schema";
import { currentEpoch, currentSyncHold } from "@/lib/sync/epoch";

/** Database and generation captured at the start of a user action. */
export type DbScope = {
  db: GlossamerDB;
  userId: string | null;
  epoch: number;
};

export function captureScope(): DbScope {
  return {
    db: getDb(),
    userId: getActiveUserId(),
    epoch: currentEpoch(),
  };
}

/**
 * Whether a write that started on `scope` may still touch that database.
 * A signed-out or cleared session must not receive the write, including
 * via whichever database is current now. A guest click that overlaps the
 * login prompt still belongs in the guest database.
 */
export function scopeWritable(scope: DbScope): boolean {
  const hold = currentSyncHold();
  if (hold === "teardown" || hold === "flushing") return false;
  if (getActiveUserId() === scope.userId) return true;
  return scope.userId === null && hold === "login-choice";
}
