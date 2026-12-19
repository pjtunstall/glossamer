import { contextId } from "@/lib/contextId";
import { contextSentenceStillUsed } from "@/lib/contextStillUsed";
import { legacyDate } from "@/lib/time";
import { emitLibraryChange } from "@/lib/realtime/libraryEvents";
import { dbConstraintMessage, invalidIdMessage } from "@/lib/limitMessages";
import { clampLookupChain } from "@/lib/lookup/chain";
import {
  privateJson,
  readJsonObject,
  requireAccountAuth,
  serializeLookup,
} from "@/lib/server/apiHelpers";
import { limitFailureFromDbError } from "@/lib/server/dbErrors";
import { withUser } from "@/lib/server/withUser";
import { contexts, lookups } from "@/lib/server/schema";
import {
  clampContextSentence,
  clampLemma,
  isValidId,
} from "@/lib/validateLimits";
import { and, asc, eq, ne } from "drizzle-orm";

const MAX_PATCH_BODY_BYTES = 32 * 1024;

type RouteContext = { params: Promise<{ id: string }> };

/**
 * Promote a `not_found` lookup row to `found` (updating `lemma` and `chain`
 * and inserting the context sentence if non-empty). Idempotent if already
 * `found`.
 */
export async function PATCH(
  request: Request,
  context: RouteContext,
): Promise<Response> {
  const auth = await requireAccountAuth(request);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  if (!isValidId(id)) {
    return privateJson(
      { error: invalidIdMessage(), code: "invalid_id" },
      400,
    );
  }

  const parsed = await readJsonObject(request, MAX_PATCH_BODY_BYTES);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  const nextLemma =
    typeof body.lemma === "string" ? clampLemma(body.lemma) || null : null;
  const nextChain = clampLookupChain(body.chain);

  try {
    const result = await withUser(auth.userId, async (tx) => {
      const [existing] = await tx
        .select()
        .from(lookups)
        .where(and(eq(lookups.userId, auth.userId), eq(lookups.id, id)))
        .limit(1);
      if (!existing) {
        return { notFound: true as const };
      }

      let row = existing;
      let promoted = false;
      if (existing.status === "not_found") {
        const [updated] = await tx
          .update(lookups)
          .set({
            status: "found",
            lemma: nextLemma,
            chain: nextChain.length > 0 ? nextChain : null,
          })
          .where(and(eq(lookups.userId, auth.userId), eq(lookups.id, id)))
          .returning();
        if (updated) {
          row = updated;
          promoted = true;
        }
      }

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
                createdAt: legacyDate(Temporal.Now.instant()),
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
        promoted,
        contexts: contextRows.map((c) => c.sentence),
        contextError,
      };
    });

    if ("notFound" in result) {
      return privateJson({ error: "Not found" }, 404);
    }

    await emitLibraryChange(auth.userId, {
      scope: "lookups",
      language: result.row.language,
    });
    return privateJson({
      lookup: serializeLookup(result.row),
      promoted: result.promoted,
      contexts: result.contexts,
      ...(result.contextError ? { contextError: result.contextError } : {}),
    });
  } catch (error) {
    const failure = limitFailureFromDbError(error);
    if (failure) {
      return privateJson({ error: failure.message, code: failure.code }, 400);
    }
    return privateJson({ error: dbConstraintMessage() }, 500);
  }
}

/**
 * Delete a lookup row and, in the same transaction, remove its context sentence
 * if no other lookup for `(userId, language, lemma)` still references it.
 */
export async function DELETE(
  request: Request,
  context: RouteContext,
): Promise<Response> {
  const auth = await requireAccountAuth(request);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  if (!isValidId(id)) {
    return privateJson(
      { error: invalidIdMessage(), code: "invalid_id" },
      400,
    );
  }

  let removedLanguage: string | null = null;
  await withUser(auth.userId, async (tx) => {
    const [removed] = await tx
      .delete(lookups)
      .where(and(eq(lookups.userId, auth.userId), eq(lookups.id, id)))
      .returning();

    if (removed) removedLanguage = removed.language;
    if (!removed?.lemma) return;
    const ctxSentence = clampContextSentence(removed.sentence);
    if (!ctxSentence) return;

    const siblings = await tx
      .select({ sentence: lookups.sentence })
      .from(lookups)
      .where(
        and(
          eq(lookups.userId, auth.userId),
          eq(lookups.language, removed.language),
          eq(lookups.lemma, removed.lemma),
          ne(lookups.id, id),
        ),
      );
    const stillUsed = contextSentenceStillUsed(
      siblings.map((row) => row.sentence),
      ctxSentence,
    );
    if (stillUsed) return;

    await tx
      .delete(contexts)
      .where(
        and(
          eq(contexts.userId, auth.userId),
          eq(contexts.language, removed.language),
          eq(contexts.lemma, removed.lemma),
          eq(contexts.sentence, ctxSentence),
        ),
      );
  });

  if (removedLanguage) {
    await emitLibraryChange(auth.userId, {
      scope: "lookups",
      language: removedLanguage,
    });
  }
  return privateJson({ ok: true });
}
