import { EDITION, LOOKUP_PAGE_SIZE } from "@/lib/config";
import { legacyDate, legacyDateFromEpochMilliseconds } from "@/lib/time";
import { lookupPageFromNewest } from "@/lib/lookup/historyPage";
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
import { withUser } from "@/lib/server/withUser";
import { contexts, lookups } from "@/lib/server/schema";
import {
  clampContextSentence,
  clampLanguage,
  isValidId,
  normalizeLookupFields,
} from "@/lib/validateLimits";
import { and, asc, desc, eq, sql } from "drizzle-orm";

const MAX_LOOKUP_BODY_BYTES = 64 * 1024;

function readHistoryCursor(
  url: URL,
): { ok: true; cursor: { looked_up_at: number; id: string } | null } | { ok: false; response: Response } {
  const beforeRaw = url.searchParams.get("before");
  const beforeId = url.searchParams.get("before_id");
  if (beforeRaw === null && beforeId === null) {
    return { ok: true, cursor: null };
  }
  if (
    beforeRaw === null ||
    beforeId === null ||
    !/^\d+$/.test(beforeRaw) ||
    !isValidId(beforeId)
  ) {
    return {
      ok: false,
      response: privateJson(
        { error: "That history page cursor is invalid.", code: "invalid_cursor" },
        400,
      ),
    };
  }
  const lookedUpAt = Number(beforeRaw);
  if (!Number.isSafeInteger(lookedUpAt)) {
    return {
      ok: false,
      response: privateJson(
        { error: "That history page cursor is invalid.", code: "invalid_cursor" },
        400,
      ),
    };
  }
  return { ok: true, cursor: { looked_up_at: lookedUpAt, id: beforeId } };
}

export async function GET(request: Request): Promise<Response> {
  const auth = await requireAccountAuth(request);
  if (!auth.ok) return auth.response;

  const url = new URL(request.url);
  const rawLang = url.searchParams.get("lang");
  const lang = rawLang ? clampLanguage(rawLang) : null;
  const parsedCursor = readHistoryCursor(url);
  if (!parsedCursor.ok) return parsedCursor.response;
  const cursor = parsedCursor.cursor;

  const rows = await withUser(auth.userId, (tx) =>
    tx
      .select()
    .from(lookups)
    .where(
      and(
        eq(lookups.userId, auth.userId),
        lang ? eq(lookups.language, lang) : undefined,
        cursor
          ? sql`(${lookups.lookedUpAt}, ${lookups.id} collate "C") < (${legacyDateFromEpochMilliseconds(cursor.looked_up_at)}, ${cursor.id} collate "C")`
          : undefined,
      ),
    )
    .orderBy(desc(lookups.lookedUpAt), desc(sql`${lookups.id} collate "C"`))
    .limit(LOOKUP_PAGE_SIZE + 1),
  );

  return privateJson(
    lookupPageFromNewest(rows.map(serializeLookup), LOOKUP_PAGE_SIZE),
  );
}

export async function POST(request: Request): Promise<Response> {
  const auth = await requireAccountAuth(request);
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
      ? legacyDateFromEpochMilliseconds(body.looked_up_at)
      : legacyDate(Temporal.Now.instant());

  const value = normalized.value;

  try {
    const result = await withUser(auth.userId, async (tx) => {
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
