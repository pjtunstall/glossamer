import { emitLibraryChange } from "@/lib/realtime/libraryEvents";
import { privateJson, readAccountSession } from "@/lib/server/apiHelpers";
import { getSql } from "@/lib/server/postgres";
import { contexts, lookups, preferences, texts } from "@/lib/server/schema";
import { sessionIsFresh } from "@/lib/sessionFresh";
import { eq } from "drizzle-orm";

/**
 * Delete all saved app data for the current user (keeps the auth account).
 * Requires a fresh session.
 */
export async function DELETE(request: Request): Promise<Response> {
  const account = await readAccountSession(request);
  if (!account.ok) return account.response;
  if (!sessionIsFresh(account.session.session.createdAt)) {
    return privateJson(
      { error: "Confirm with your sign-in provider, then retry." },
      403,
    );
  }
  const userId = account.session.user.id;

  const db = getSql();
  await db.transaction(async (tx) => {
    await tx.delete(texts).where(eq(texts.userId, userId));
    await tx.delete(lookups).where(eq(lookups.userId, userId));
    await tx.delete(contexts).where(eq(contexts.userId, userId));
    await tx.delete(preferences).where(eq(preferences.userId, userId));
  });

  await emitLibraryChange(userId, { scope: "library" });
  return privateJson({ ok: true });
}
