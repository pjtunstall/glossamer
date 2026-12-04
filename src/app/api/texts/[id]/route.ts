import { allocateUniqueTitle } from "@/lib/db/titles";
import {
  PASSAGE_CHANGED,
  readUpdatedAtMs,
  updatedAtMatches,
} from "@/lib/realtime/libraryChannel";
import { emitLibraryChange } from "@/lib/realtime/libraryEvents";
import {
  dbConstraintMessage,
  invalidIdMessage,
  invalidTextMessage,
} from "@/lib/limitMessages";
import {
  privateJson,
  readJsonObject,
  requireAccountAuth,
  serializeText,
} from "@/lib/server/apiHelpers";
import { limitFailureFromDbError } from "@/lib/server/dbErrors";
import { getSql } from "@/lib/server/postgres";
import { texts } from "@/lib/server/schema";
import {
  clampLanguage,
  clampLanguageLabel,
  contentTooLong,
  isValidId,
  normalizeTextFields,
} from "@/lib/validateLimits";
import { and, eq, ne, sql } from "drizzle-orm";

const MAX_TEXT_BODY_BYTES = 512 * 1024;

type RouteContext = { params: Promise<{ id: string }> };

export async function PATCH(
  request: Request,
  context: RouteContext,
): Promise<Response> {
  const auth = await requireAccountAuth(request, { mutate: true });
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  if (!isValidId(id)) {
    return privateJson(
      { error: invalidIdMessage(), code: "invalid_id" },
      400,
    );
  }

  const parsed = await readJsonObject(request, MAX_TEXT_BODY_BYTES);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  const rawContent = body.content;
  if (rawContent !== undefined) {
    if (typeof rawContent !== "string") {
      return privateJson(
        { error: invalidTextMessage(), code: "invalid_text" },
        400,
      );
    }
    const tooLong = contentTooLong(rawContent);
    if (tooLong) {
      return privateJson({ error: tooLong.message, code: tooLong.code }, 400);
    }
  }
  const rawLanguage = body.language;
  if (rawLanguage !== undefined && typeof rawLanguage !== "string") {
    return privateJson(
      { error: invalidTextMessage(), code: "invalid_text" },
      400,
    );
  }
  const rawLanguageLabel = body.languageLabel;
  if (rawLanguageLabel !== undefined && typeof rawLanguageLabel !== "string") {
    return privateJson(
      { error: invalidTextMessage(), code: "invalid_text" },
      400,
    );
  }
  const rawTitle = body.title;
  if (rawTitle !== undefined && typeof rawTitle !== "string") {
    return privateJson(
      { error: invalidTextMessage(), code: "invalid_text" },
      400,
    );
  }
  const expectedUpdatedAt = readUpdatedAtMs(body.updated_at);
  if (expectedUpdatedAt === null) {
    return privateJson(
      { error: invalidTextMessage(), code: "invalid_text" },
      400,
    );
  }

  const db = getSql();
  try {
    const result = await db.transaction(async (tx) => {
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(1, hashtext(${auth.userId}))`,
      );

      const [existing] = await tx
        .select()
        .from(texts)
        .where(and(eq(texts.userId, auth.userId), eq(texts.id, id)))
        .limit(1);
      if (!existing) {
        return { notFound: true as const };
      }
      if (!updatedAtMatches(existing.updatedAt, expectedUpdatedAt)) {
        return { conflict: existing };
      }

      const nextLanguage =
        rawLanguage !== undefined
          ? clampLanguage(rawLanguage)
          : existing.language;
      if (!nextLanguage) {
        return {
          error: { code: "invalid_text" as const, message: invalidTextMessage() },
        };
      }
      const nextLanguageLabel =
        rawLanguageLabel !== undefined
          ? rawLanguageLabel.trim()
            ? clampLanguageLabel(rawLanguageLabel)
            : nextLanguage
          : existing.languageLabel;
      const nextContent =
        rawContent !== undefined ? rawContent : existing.content;

      let nextTitle = existing.title;
      if (rawTitle !== undefined) {
        const otherTitles = await tx
          .select({ title: texts.title })
          .from(texts)
          .where(and(eq(texts.userId, auth.userId), ne(texts.id, id)));
        const taken = new Set(otherTitles.map((r) => r.title));
        nextTitle = allocateUniqueTitle(rawTitle, taken, nextLanguageLabel);
      }

      const normalized = normalizeTextFields({
        id,
        title: nextTitle,
        language: nextLanguage,
        languageLabel: nextLanguageLabel,
        content: nextContent,
      });
      if (!normalized.ok) {
        return { error: normalized.error };
      }

      const [updated] = await tx
        .update(texts)
        .set({
          title: normalized.value.title,
          language: normalized.value.language,
          languageLabel: normalized.value.languageLabel,
          content: normalized.value.content,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(texts.userId, auth.userId),
            eq(texts.id, id),
            eq(texts.updatedAt, existing.updatedAt),
          ),
        )
        .returning();

      if (updated) return { row: updated };
      const [raced] = await tx
        .select()
        .from(texts)
        .where(and(eq(texts.userId, auth.userId), eq(texts.id, id)))
        .limit(1);
      return raced ? { conflict: raced } : { notFound: true as const };
    });

    if ("notFound" in result) {
      return privateJson({ error: "Not found" }, 404);
    }
    if ("conflict" in result && result.conflict) {
      return privateJson(
        {
          error: PASSAGE_CHANGED,
          code: "conflict",
          text: serializeText(result.conflict),
        },
        409,
      );
    }
    if ("error" in result && result.error) {
      return privateJson(
        { error: result.error.message, code: result.error.code },
        400,
      );
    }
    await emitLibraryChange(auth.userId, { scope: "texts" });
    return privateJson({ text: serializeText(result.row) });
  } catch (error) {
    const failure = limitFailureFromDbError(error);
    if (failure) {
      return privateJson({ error: failure.message, code: failure.code }, 400);
    }
    return privateJson({ error: dbConstraintMessage() }, 500);
  }
}

export async function DELETE(
  request: Request,
  context: RouteContext,
): Promise<Response> {
  const auth = await requireAccountAuth(request, { mutate: true });
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  if (!isValidId(id)) {
    return privateJson(
      { error: invalidIdMessage(), code: "invalid_id" },
      400,
    );
  }

  const parsed = await readJsonObject(request, MAX_TEXT_BODY_BYTES);
  if (!parsed.ok) return parsed.response;
  const expectedUpdatedAt = readUpdatedAtMs(parsed.data.updated_at);
  if (expectedUpdatedAt === null) {
    return privateJson(
      { error: invalidTextMessage(), code: "invalid_text" },
      400,
    );
  }

  const db = getSql();
  const outcome = await db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(texts)
      .where(and(eq(texts.userId, auth.userId), eq(texts.id, id)))
      .limit(1);
    if (!existing) return { missing: true as const };
    if (!updatedAtMatches(existing.updatedAt, expectedUpdatedAt)) {
      return { conflict: existing };
    }
    const [removed] = await tx
      .delete(texts)
      .where(
        and(
          eq(texts.userId, auth.userId),
          eq(texts.id, id),
          eq(texts.updatedAt, existing.updatedAt),
        ),
      )
      .returning();
    if (removed) return { deleted: true as const };
    const [raced] = await tx
      .select()
      .from(texts)
      .where(and(eq(texts.userId, auth.userId), eq(texts.id, id)))
      .limit(1);
    return raced ? { conflict: raced } : { missing: true as const };
  });

  if ("conflict" in outcome && outcome.conflict) {
    return privateJson(
      {
        error: PASSAGE_CHANGED,
        code: "conflict",
        text: serializeText(outcome.conflict),
      },
      409,
    );
  }
  if ("deleted" in outcome) {
    await emitLibraryChange(auth.userId, { scope: "texts" });
  }
  return privateJson({ ok: true });
}
