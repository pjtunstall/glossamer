import {
  privateJson,
  requireAccountAuth,
  serializePreferences,
  serializeText,
} from "@/lib/server/apiHelpers";
import { getSql } from "@/lib/server/postgres";
import { preferences, texts } from "@/lib/server/schema";
import { asc, eq } from "drizzle-orm";

export async function GET(request: Request): Promise<Response> {
  const auth = await requireAccountAuth(request);
  if (!auth.ok) return auth.response;

  const db = getSql();
  const [prefRows, textRows] = await Promise.all([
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
  ]);

  return privateJson({
    preferences: serializePreferences(prefRows[0]),
    texts: textRows.map(serializeText),
  });
}
