import { ACCOUNT_MAX_BODY_BYTES, WRITE_BATCH } from "@/lib/config";
import { emitLibraryChange } from "@/lib/realtime/libraryEvents";
import { dbConstraintMessage } from "@/lib/limitMessages";
import {
  chunkArray,
  privateJson,
  readJsonObject,
  requireAccountAuth,
} from "@/lib/server/apiHelpers";
import { limitFailureFromDbError } from "@/lib/server/dbErrors";
import {
  planGuestMerge,
  type GuestMergeSkip,
} from "@/lib/server/mergeGuest";
import { getSql } from "@/lib/server/postgres";
import { contexts, lookups, texts } from "@/lib/server/schema";
import { eq, sql } from "drizzle-orm";

export type AccountMergeResponse =
  | {
      ok: true;
      counts: { texts: number; lookups: number; contexts: number };
      reassigned: { texts: number; lookups: number };
      skipped: GuestMergeSkip[];
    }
  | {
      ok: false;
      error: string;
      code?: string;
    };

/**
 * Merge local guest IndexedDB rows into the signed-in user's account in one
 * transaction, preserving existing account data. Fails cleanly without writing
 * if combined rows would exceed the 20 MiB text quota or 10k row caps.
 */
export async function POST(request: Request): Promise<Response> {
  const auth = await requireAccountAuth(request, { mutate: true });
  if (!auth.ok) return auth.response;

  const parsed = await readJsonObject(request, ACCOUNT_MAX_BODY_BYTES);
  if (!parsed.ok) return parsed.response;

  const db = getSql();
  try {
    const result = await db.transaction(async (tx) => {
      // Lock in trigger order (1 = texts, 2 = lookups, 3 = contexts).
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(1, hashtext(${auth.userId}))`,
      );
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(2, hashtext(${auth.userId}))`,
      );
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(3, hashtext(${auth.userId}))`,
      );

      const existingTexts = await tx
        .select({
          id: texts.id,
          title: texts.title,
          language: texts.language,
          languageLabel: texts.languageLabel,
          content: texts.content,
        })
        .from(texts)
        .where(eq(texts.userId, auth.userId));
      const existingLookups = await tx
        .select({
          id: lookups.id,
          language: lookups.language,
          edition: lookups.edition,
          surface: lookups.surface,
          sentence: lookups.sentence,
          lemma: lookups.lemma,
          status: lookups.status,
          chain: lookups.chain,
        })
        .from(lookups)
        .where(eq(lookups.userId, auth.userId));
      const existingContexts = await tx
        .select({
          id: contexts.id,
          language: contexts.language,
          lemma: contexts.lemma,
          sentence: contexts.sentence,
        })
        .from(contexts)
        .where(eq(contexts.userId, auth.userId));

      const plan = planGuestMerge(parsed.data, {
        texts: existingTexts,
        lookups: existingLookups,
        contexts: existingContexts,
      });
      if (!plan.ok) {
        return plan;
      }

      for (const chunk of chunkArray(plan.texts, WRITE_BATCH)) {
        await tx.insert(texts).values(
          chunk.map((row) => ({
            ...row,
            userId: auth.userId,
          })),
        );
      }

      for (const chunk of chunkArray(plan.lookups, WRITE_BATCH)) {
        await tx.insert(lookups).values(
          chunk.map((row) => ({
            ...row,
            userId: auth.userId,
          })),
        );
      }

      for (const chunk of chunkArray(plan.contexts, WRITE_BATCH)) {
        await tx
          .insert(contexts)
          .values(
            chunk.map((row) => ({
              ...row,
              userId: auth.userId,
            })),
          )
          .onConflictDoNothing();
      }

      return {
        ok: true as const,
        counts: {
          texts: plan.texts.length,
          lookups: plan.lookups.length,
          contexts: plan.contexts.length,
        },
        reassigned: plan.reassigned,
        skipped: plan.skipped,
      };
    });

    if (!result.ok) {
      return privateJson(
        { ok: false, error: result.error, code: result.code },
        400,
      );
    }

    await emitLibraryChange(auth.userId, { scope: "library" });
    return privateJson(result);
  } catch (error) {
    const failure = limitFailureFromDbError(error);
    return privateJson(
      {
        ok: false,
        error: failure ? failure.message : dbConstraintMessage(),
        ...(failure ? { code: failure.code } : {}),
      },
      400,
    );
  }
}
