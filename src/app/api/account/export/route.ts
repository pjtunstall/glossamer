import {
  privateJson,
  requireAccountAuth,
  serializeContext,
  serializeLookup,
  serializePreferences,
  serializeText,
} from "@/lib/server/apiHelpers";
import { withUser } from "@/lib/server/withUser";
import { contexts, lookups, preferences, texts } from "@/lib/server/schema";
import { asc, desc, eq } from "drizzle-orm";

/**
 * Export the signed-in user's full account library as a version-1 JSON payload
 * compatible with `parseExportPayload` / `POST /api/account/import`.
 * Requires a recent session.
 */
export async function GET(request: Request): Promise<Response> {
  const auth = await requireAccountAuth(request, { recent: true });
  if (!auth.ok) return auth.response;

  const [prefRows, textRows, lookupRows, contextRows] = await withUser(
    auth.userId,
    async (tx) => {
      const prefs = await tx
        .select()
        .from(preferences)
        .where(eq(preferences.userId, auth.userId))
        .limit(1);
      const savedTexts = await tx
        .select()
        .from(texts)
        .where(eq(texts.userId, auth.userId))
        .orderBy(asc(texts.createdAt), asc(texts.id));
      const savedLookups = await tx
        .select()
        .from(lookups)
        .where(eq(lookups.userId, auth.userId))
        .orderBy(desc(lookups.lookedUpAt), desc(lookups.id));
      const savedContexts = await tx
        .select()
        .from(contexts)
        .where(eq(contexts.userId, auth.userId))
        .orderBy(asc(contexts.createdAt), asc(contexts.id));
      return [prefs, savedTexts, savedLookups, savedContexts] as const;
    },
  );

  const prefs = serializePreferences(prefRows[0]);

  return privateJson({
    version: 1,
    exported_at: Temporal.Now.instant().toString(),
    ...(prefs ? { preferences: prefs } : {}),
    texts: textRows.map(serializeText),
    lookups: lookupRows.map(serializeLookup),
    contexts: contextRows.map(serializeContext),
  });
}
