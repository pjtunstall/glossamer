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
  planGuestBring,
  type GuestBringSkip,
} from "@/lib/server/bringGuest";
import { getSql } from "@/lib/server/postgres";
import { contexts, lookups, texts } from "@/lib/server/schema";
import { eq, sql } from "drizzle-orm";

export type AccountBringResponse =
  | {
      ok: true;
      counts: { texts: number; lookups: number; contexts: number };
      skipped: GuestBringSkip[];
    }
  | {
      ok: false;
      error: string;
      code?: string;
    };

const ACCOUNT_NOT_EMPTY =
  "This account already has saved texts, lookups, or context sentences.";

/**
 * Copy local guest IndexedDB rows into a signed-in account that has none yet.
 * Refuses when the account already has texts, lookups, or context sentences.
 * Fails without writing if the payload would exceed the 20 MiB text quota
 * or the 10k row caps.
 */
export async function POST(request: Request): Promise<Response> {
  const auth = await requireAccountAuth(request);
  if (!auth.ok) return auth.response;

  const parsed = await readJsonObject(request, ACCOUNT_MAX_BODY_BYTES);
  if (!parsed.ok) return parsed.response;

  const plan = planGuestBring(parsed.data);
  if (!plan.ok) {
    return privateJson(
      { ok: false, error: plan.error, code: plan.code },
      400,
    );
  }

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

      const [existingText] = await tx
        .select({ id: texts.id })
        .from(texts)
        .where(eq(texts.userId, auth.userId))
        .limit(1);
      const [existingLookup] = await tx
        .select({ id: lookups.id })
        .from(lookups)
        .where(eq(lookups.userId, auth.userId))
        .limit(1);
      const [existingContext] = await tx
        .select({ id: contexts.id })
        .from(contexts)
        .where(eq(contexts.userId, auth.userId))
        .limit(1);
      if (existingText || existingLookup || existingContext) {
        return {
          ok: false as const,
          code: "account_not_empty",
          error: ACCOUNT_NOT_EMPTY,
        };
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
