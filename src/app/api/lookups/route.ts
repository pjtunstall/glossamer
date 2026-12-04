import { EDITION } from "@/lib/config";
import { emitLibraryChange } from "@/lib/realtime/libraryEvents";
import { contextId } from "@/lib/contextId";
import { dbConstraintMessage } from "@/lib/limitMessages";
import { clampLookupChain } from "@/lib/lookup/chain";
import {
  privateJson,
  readJsonObject,
  requireAccountAuth,
  serializeLookup,
} from "@/lib/server/apiHelpers";
import { limitFailureFromDbError } from "@/lib/server/dbErrors";
import { getSql } from "@/lib/server/postgres";
import { contexts, lookups } from "@/lib/server/schema";
import {
  clampContextSentence,
  clampLanguage,
  normalizeLookupFields,
} from "@/lib/validateLimits";
import { and, asc, desc, eq } from "drizzle-orm";

const MAX_LOOKUP_BODY_BYTES = 64 * 1024;

export async function GET(request: Request): Promise<Response> {
  const auth = await requireAccountAuth(request);
  if (!auth.ok) return auth.response;

  const url = new URL(request.url);
  const rawLang = url.searchParams.get("lang");
  const lang = rawLang ? clampLanguage(rawLang) : null;

  const db = getSql();
  const rows = await db
    .select()
    .from(lookups)
    .where(
      lang
        ? and(eq(lookups.userId, auth.userId), eq(lookups.language, lang))
        : eq(lookups.userId, auth.userId),
    )
    .orderBy(desc(lookups.lookedUpAt), desc(lookups.id));

  return privateJson({ lookups: rows.map(serializeLookup) });
}

export async function POST(request: Request): Promise<Response> {
  const auth = await requireAccountAuth(request, { mutate: true });
  if (!auth.ok) return auth.response;

  const parsed = await readJsonObject(request, MAX_LOOKUP_BODY_BYTES);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  const id = body.id === undefined ? crypto.randomUUID() : body.id;
  const normalized = normalizeLookupFields({
    id,
    language: body.language,
    edition: body.edition ?? EDITION,
    surface: body.surface,
    sentence: body.sentence ?? "",
    lemma: body.lemma ?? null,
    status: body.status ?? "found",
  });
  if (!normalized.ok) {
    return privateJson(
      { error: normalized.error.message, code: normalized.error.code },
      400,
    );
  }

  const chain = clampLookupChain(body.chain);
  const lookedUpAt =
    typeof body.looked_up_at === "number" &&
    Number.isFinite(body.looked_up_at) &&
    body.looked_up_at > 0
      ? new Date(body.looked_up_at)
      : new Date();

  const value = normalized.value;
  const db = getSql();

  try {
    const result = await db.transaction(async (tx) => {
      const [inserted] = await tx
        .insert(lookups)
        .values({
          id: value.id,
          userId: auth.userId,
          language: value.language,
          edition: value.edition,
          surface: value.surface,
          sentence: value.sentence,
          lemma: value.lemma,
          chain: chain.length > 0 ? chain : null,
          status: value.status,
          lookedUpAt,
        })
        .onConflictDoNothing({ target: [lookups.userId, lookups.id] })
        .returning();

      let row = inserted;
      let created = Boolean(inserted);
      if (!row) {
        const [existing] = await tx
          .select()
          .from(lookups)
          .where(and(eq(lookups.userId, auth.userId), eq(lookups.id, value.id)))
          .limit(1);
        row = existing;
        created = false;
      }
      if (!row) return null;

      let contextError: string | undefined;
      const ctxSentence = clampContextSentence(row.sentence);
      if (row.status === "found" && row.lemma && ctxSentence) {
        const ctxId = contextId(row.language, row.lemma, ctxSentence);
        try {
          await tx.transaction(async (nested) => {
            await nested
              .insert(contexts)
              .values({
                id: ctxId,
                userId: auth.userId,
                language: row.language,
                lemma: row.lemma!,
                sentence: ctxSentence,
                createdAt: new Date(),
              })
              .onConflictDoNothing();
          });
        } catch (ctxErr) {
          const failure = limitFailureFromDbError(ctxErr);
          if (failure) {
            contextError = failure.message;
          } else {
            throw ctxErr;
          }
        }
      }

      const contextRows = row.lemma
        ? await tx
            .select({ sentence: contexts.sentence })
            .from(contexts)
            .where(
              and(
                eq(contexts.userId, auth.userId),
                eq(contexts.language, row.language),
                eq(contexts.lemma, row.lemma),
              ),
            )
            .orderBy(asc(contexts.createdAt), asc(contexts.id))
        : [];

      return {
        row,
        created,
        contexts: contextRows.map((c) => c.sentence),
        contextError,
      };
    });

    if (!result) {
      return privateJson({ error: dbConstraintMessage() }, 500);
    }

    await emitLibraryChange(auth.userId, {
      scope: "lookups",
      language: result.row.language,
    });
    return privateJson(
      {
        lookup: serializeLookup(result.row),
        contexts: result.contexts,
        ...(result.contextError ? { contextError: result.contextError } : {}),
      },
      result.created ? 201 : 200,
    );
  } catch (error) {
    const failure = limitFailureFromDbError(error);
    if (failure) {
      return privateJson({ error: failure.message, code: failure.code }, 400);
    }
    return privateJson({ error: dbConstraintMessage() }, 500);
  }
}
