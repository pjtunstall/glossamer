import { emitLibraryChange } from "@/lib/realtime/libraryEvents";
import {
  recentSessionRefusal,
  privateJson,
  readAccountSession,
} from "@/lib/server/apiHelpers";
import { withUser } from "@/lib/server/withUser";
import { contexts, lookups, preferences, texts } from "@/lib/server/schema";
import { eq } from "drizzle-orm";

/**
 * Delete all saved app data for the current user (keeps the auth account).
 * Requires a recent session.
 */
export async function DELETE(request: Request): Promise<Response> {
  const account = await readAccountSession(request);
  if (!account.ok) return account.response;
  const stale = recentSessionRefusal(account.session.session.createdAt);
  if (stale) return stale;
  const userId = account.session.user.id;

  await withUser(userId, async (tx) => {
    await tx.delete(texts).where(eq(texts.userId, userId));
    await tx.delete(lookups).where(eq(lookups.userId, userId));
    await tx.delete(contexts).where(eq(contexts.userId, userId));
    await tx.delete(preferences).where(eq(preferences.userId, userId));
  });

  await emitLibraryChange(userId, { scope: "library" });
  return privateJson({ ok: true });
}
