import {
  privateJson,
  requireAccountAuth,
  serializeContext,
  serializeLookup,
  serializePreferences,
  serializeText,
} from "@/lib/server/apiHelpers";
import { getSql } from "@/lib/server/postgres";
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

  const db = getSql();
  const [prefRows, textRows, lookupRows, contextRows] = await Promise.all([
    db
      .select()
      .from(preferences)
      .where(eq(preferences.userId, auth.userId))
      .limit(1),
    db
      .select()
      .from(texts)
      .where(eq(texts.userId, auth.userId))
      .orderBy(asc(texts.createdAt), asc(texts.id)),
    db
      .select()
      .from(lookups)
      .where(eq(lookups.userId, auth.userId))
      .orderBy(desc(lookups.lookedUpAt), desc(lookups.id)),
    db
      .select()
      .from(contexts)
      .where(eq(contexts.userId, auth.userId))
      .orderBy(asc(contexts.createdAt), asc(contexts.id)),
  ]);

  const prefs = serializePreferences(prefRows[0]);

  return privateJson({
    version: 1,
    exported_at: new Date().toISOString(),
    ...(prefs ? { preferences: prefs } : {}),
    texts: textRows.map(serializeText),
    lookups: lookupRows.map(serializeLookup),
    contexts: contextRows.map(serializeContext),
  });
}
