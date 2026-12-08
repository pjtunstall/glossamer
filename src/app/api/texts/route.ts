import { allocateUniqueTitle } from "@/lib/db/titles";
import { legacyDate } from "@/lib/time";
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
import { withUser } from "@/lib/server/withUser";
import { texts } from "@/lib/server/schema";
import {
  clampLanguage,
  clampLanguageLabel,
  contentTooLong,
  isValidId,
  normalizeTextFields,
} from "@/lib/validateLimits";
import { and, asc, eq, sql } from "drizzle-orm";

const MAX_TEXT_BODY_BYTES = 512 * 1024;

export async function GET(request: Request): Promise<Response> {
  const auth = await requireAccountAuth(request);
  if (!auth.ok) return auth.response;

  const rows = await withUser(auth.userId, (tx) =>
    tx
      .select()
      .from(texts)
      .where(eq(texts.userId, auth.userId))
      .orderBy(asc(texts.createdAt), asc(texts.id)),
  );

  return privateJson({ texts: rows.map(serializeText) });
}

export async function POST(request: Request): Promise<Response> {
  const auth = await requireAccountAuth(request);
  if (!auth.ok) return auth.response;

  const parsed = await readJsonObject(request, MAX_TEXT_BODY_BYTES);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  const id = body.id === undefined ? crypto.randomUUID() : body.id;
  if (!isValidId(id)) {
    return privateJson(
      { error: invalidIdMessage(), code: "invalid_id" },
      400,
    );
  }
  if (typeof body.content !== "string" || typeof body.language !== "string") {
    return privateJson(
      { error: invalidTextMessage(), code: "invalid_text" },
      400,
    );
  }
  const tooLong = contentTooLong(body.content);
  if (tooLong) {
    return privateJson({ error: tooLong.message, code: tooLong.code }, 400);
  }
  const language = clampLanguage(body.language);
  if (!language) {
    return privateJson(
      { error: invalidTextMessage(), code: "invalid_text" },
      400,
    );
  }
  const languageLabel =
    typeof body.languageLabel === "string" && body.languageLabel.trim()
      ? clampLanguageLabel(body.languageLabel)
      : language;
  const rawTitle = typeof body.title === "string" ? body.title : "";

  try {
    const result = await withUser(auth.userId, async (tx) => {
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(1, hashtext(${auth.userId}))`,
      );

      const [existing] = await tx
        .select()
        .from(texts)
        .where(and(eq(texts.userId, auth.userId), eq(texts.id, id)))
        .limit(1);
      if (existing) {
        return { row: existing, created: false as const };
      }

      const otherTitles = await tx
        .select({ title: texts.title })
        .from(texts)
        .where(eq(texts.userId, auth.userId));
      const taken = new Set(otherTitles.map((r) => r.title));
      const uniqueTitle = allocateUniqueTitle(rawTitle, taken, languageLabel);

      const normalized = normalizeTextFields({
        id,
        title: uniqueTitle,
        language,
        languageLabel,
        content: body.content,
      });
      if (!normalized.ok) {
        return { error: normalized.error };
      }

      const now = legacyDate(Temporal.Now.instant());
      const [inserted] = await tx
        .insert(texts)
        .values({
          id: normalized.value.id,
          userId: auth.userId,
          title: normalized.value.title,
          language: normalized.value.language,
          languageLabel: normalized.value.languageLabel,
          content: normalized.value.content,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoNothing({ target: [texts.userId, texts.id] })
        .returning();

      if (inserted) {
        return { row: inserted, created: true as const };
      }

      const [raced] = await tx
        .select()
        .from(texts)
        .where(and(eq(texts.userId, auth.userId), eq(texts.id, id)))
        .limit(1);
      return raced ? { row: raced, created: false as const } : null;
    });

    if (!result) {
      return privateJson({ error: dbConstraintMessage() }, 500);
    }
    if ("error" in result && result.error) {
      return privateJson(
        { error: result.error.message, code: result.error.code },
        400,
      );
    }
    await emitLibraryChange(auth.userId, { scope: "texts" });
    return privateJson(
      { text: serializeText(result.row) },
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
