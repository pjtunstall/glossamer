import { privateJson, requireAccountAuth } from "@/lib/server/apiHelpers";
import { withUser } from "@/lib/server/withUser";
import { contexts } from "@/lib/server/schema";
import { clampLanguage, clampLemma } from "@/lib/validateLimits";
import { and, asc, eq } from "drizzle-orm";

export async function GET(request: Request): Promise<Response> {
  const auth = await requireAccountAuth(request);
  if (!auth.ok) return auth.response;

  const url = new URL(request.url);
  const rawLang = url.searchParams.get("lang") ?? "";
  const rawLemma = url.searchParams.get("lemma") ?? "";
  const language = clampLanguage(rawLang);
  const lemma = clampLemma(rawLemma);

  if (!language || !lemma) {
    return privateJson({ contexts: [] });
  }

  const rows = await withUser(auth.userId, (tx) =>
    tx
      .select({ sentence: contexts.sentence })
    .from(contexts)
    .where(
      and(
        eq(contexts.userId, auth.userId),
        eq(contexts.language, language),
        eq(contexts.lemma, lemma),
      ),
    )
    .orderBy(asc(contexts.createdAt), asc(contexts.id)),
  );

  return privateJson({ contexts: rows.map((row) => row.sentence) });
}
