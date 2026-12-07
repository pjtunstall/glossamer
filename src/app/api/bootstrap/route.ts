import {
  privateJson,
  requireAccountAuth,
  serializePreferences,
  serializeText,
} from "@/lib/server/apiHelpers";
import { preferences, texts } from "@/lib/server/schema";
import { withUser } from "@/lib/server/withUser";
import { asc, eq } from "drizzle-orm";

export async function GET(request: Request): Promise<Response> {
  const auth = await requireAccountAuth(request);
  if (!auth.ok) return auth.response;

  const [prefRows, textRows] = await withUser(auth.userId, async (tx) => {
    const prefs = await tx
      .select()
      .from(preferences)
      .where(eq(preferences.userId, auth.userId))
      .limit(1);
    const saved = await tx
      .select()
      .from(texts)
      .where(eq(texts.userId, auth.userId))
      .orderBy(asc(texts.createdAt), asc(texts.id));
    return [prefs, saved] as const;
  });

  return privateJson({
    preferences: serializePreferences(prefRows[0]),
    texts: textRows.map(serializeText),
  });
}
