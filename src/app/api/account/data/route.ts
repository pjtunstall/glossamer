import { auth } from "@/lib/auth";
import { emitLibraryChange } from "@/lib/realtime/libraryEvents";
import { privateJson } from "@/lib/server/apiHelpers";
import { getSql } from "@/lib/server/postgres";
import { contexts, lookups, preferences, texts } from "@/lib/server/schema";
import { mutationOriginAllowed } from "@/lib/server/sameOrigin";
import { sessionIsFresh } from "@/lib/sessionFresh";
import { eq } from "drizzle-orm";
import { headers } from "next/headers";

/**
 * Delete all saved app data for the current user (keeps the auth account).
 * Requires a fresh session.
 */
export async function DELETE(request: Request): Promise<Response> {
  if (!mutationOriginAllowed(request)) {
    return privateJson({ error: "Forbidden" }, 403);
  }

  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user?.id) {
    return privateJson({ error: "Unauthorized" }, 401);
  }
  if (!sessionIsFresh(session.session.createdAt)) {
    return privateJson(
      { error: "Confirm with your sign-in provider, then retry." },
      403,
    );
  }
  const userId = session.user.id;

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
