import { EDITION, SYNC_BATCH } from "@/lib/config";
import {
  clampLanguage,
  clampLanguageLabel,
  estimateTextBytes,
  normalizeContextFields,
  normalizeLookupFields,
  normalizeTextFields,
  quotaWouldExceed,
} from "@/lib/validateLimits";
import { limitFailureFromDbError } from "@/lib/server/dbErrors";
import { getSql } from "@/lib/server/postgres";
import {
  contexts,
  lookups,
  preferences,
  texts,
} from "@/lib/server/schema";
import { getSessionUserId } from "@/lib/server/session";
import type {
  SyncContextPayload,
  SyncLookupPayload,
  SyncPreferencesPayload,
  SyncPullResponse,
  SyncPushRequest,
  SyncPushResponse,
  SyncRejection,
  SyncTextPayload,
} from "@/lib/sync/types";
import { and, eq, sql } from "drizzle-orm";
import { NextResponse } from "next/server";

function asPrefs(
  row: typeof preferences.$inferSelect | undefined,
): SyncPreferencesPayload | null {
  if (!row) return null;
  return {
    language: row.language,
    languageLabel: row.languageLabel,
    highlighting: row.highlighting,
  };
}

async function existingTextBytes(userId: string): Promise<number> {
  const db = getSql();
  const [row] = await db
    .select({
      bytes: sql<number>`coalesce(sum(
        (char_length(${texts.title}) + char_length(${texts.language}) +
         char_length(${texts.languageLabel}) + char_length(${texts.content})) * 2
      ), 0)`,
    })
    .from(texts)
    .where(eq(texts.userId, userId));
  return Number(row?.bytes ?? 0);
}

export async function GET(): Promise<Response> {
  const userId = await getSessionUserId();
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const db = getSql();
  const [prefsRow] = await db
    .select()
    .from(preferences)
    .where(eq(preferences.userId, userId))
    .limit(1);

  const prefs = asPrefs(prefsRow);

  const [textRows, lookupRows, contextRows] = await Promise.all([
    db.select().from(texts).where(eq(texts.userId, userId)),
    db.select().from(lookups).where(eq(lookups.userId, userId)),
    db.select().from(contexts).where(eq(contexts.userId, userId)),
  ]);

  const body: SyncPullResponse = {
    preferences: prefs,
    texts: textRows.map(
      (row): SyncTextPayload => ({
        id: row.id,
        title: row.title,
        language: row.language,
        languageLabel: row.languageLabel,
        content: row.content,
        createdAt: row.createdAt.toISOString(),
      }),
    ),
    lookups: lookupRows.map(
      (row): SyncLookupPayload => ({
        id: row.id,
        language: row.language,
        edition: row.edition,
        surface: row.surface,
        sentence: row.sentence,
        lemma: row.lemma,
        status: row.status === "not_found" ? "not_found" : "found",
        lookedUpAt: row.lookedUpAt.toISOString(),
      }),
    ),
    contexts: contextRows.map(
      (row): SyncContextPayload => ({
        id: row.id,
        language: row.language,
        lemma: row.lemma,
        sentence: row.sentence,
        createdAt: row.createdAt.toISOString(),
      }),
    ),
  };

  return NextResponse.json(body);
}

export async function POST(request: Request): Promise<Response> {
  const userId = await getSessionUserId();
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: SyncPushRequest;
  try {
    body = (await request.json()) as SyncPushRequest;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const db = getSql();
  const syncedAt = new Date();
  const rejected: SyncRejection[] = [];

  let prefsPayload: SyncPreferencesPayload | null = null;

  if (body.preferences) {
    const language =
      typeof body.preferences.language === "string"
        ? clampLanguage(body.preferences.language) || "?"
        : "?";
    const languageLabel =
      typeof body.preferences.languageLabel === "string" &&
      body.preferences.languageLabel.trim()
        ? clampLanguageLabel(body.preferences.languageLabel)
        : language;
    const highlighting = Boolean(body.preferences.highlighting);

    await db
      .insert(preferences)
      .values({
        userId,
        language,
        languageLabel,
        highlighting,
        updatedAt: syncedAt,
      })
      .onConflictDoUpdate({
        target: preferences.userId,
        set: {
          language,
          languageLabel,
          highlighting,
          updatedAt: syncedAt,
        },
      });

    prefsPayload = { language, languageLabel, highlighting };
  } else {
    const [existing] = await db
      .select()
      .from(preferences)
      .where(eq(preferences.userId, userId))
      .limit(1);
    prefsPayload = asPrefs(existing) ?? {
      language: "?",
      languageLabel: "Any",
      highlighting: true,
    };
  }

  const accepted = {
    texts: [] as string[],
    lookups: [] as string[],
    contexts: [] as string[],
  };

  let usedBytes = await existingTextBytes(userId);
  const existingIds = new Set(
    (
      await db
        .select({ id: texts.id })
        .from(texts)
        .where(eq(texts.userId, userId))
    ).map((row) => row.id),
  );

  const textBatch = (body.texts ?? []).slice(0, SYNC_BATCH);
  for (const item of textBatch) {
    const normalised = normalizeTextFields(item ?? {});
    if (!normalised.ok) {
      rejected.push({
        kind: "text",
        id: typeof item?.id === "string" ? item.id : "",
        code: normalised.error.code,
        message: normalised.error.message,
      });
      continue;
    }

    const createdAt = new Date(item?.createdAt ?? "");
    if (Number.isNaN(createdAt.getTime())) {
      rejected.push({
        kind: "text",
        id: normalised.value.id,
        code: "invalid_text",
        message: "That text could not be saved.",
      });
      continue;
    }

    const already = existingIds.has(normalised.value.id);
    if (!already) {
      const addBytes = estimateTextBytes(normalised.value);
      const quota = quotaWouldExceed(usedBytes + addBytes);
      if (quota) {
        rejected.push({
          kind: "text",
          id: normalised.value.id,
          code: quota.code,
          message: quota.message,
        });
        continue;
      }
    }

    try {
      await db
        .insert(texts)
        .values({
          id: normalised.value.id,
          userId,
          title: normalised.value.title,
          language: normalised.value.language,
          languageLabel: normalised.value.languageLabel,
          content: normalised.value.content,
          createdAt,
          syncedAt,
        })
        .onConflictDoNothing();
    } catch (error) {
      const failure = limitFailureFromDbError(error) ?? {
        code: "db_constraint" as const,
        message: "Could not save because a size limit was exceeded.",
      };
      rejected.push({
        kind: "text",
        id: normalised.value.id,
        code: failure.code,
        message: failure.message,
      });
      continue;
    }

    const [existing] = await db
      .select({ id: texts.id })
      .from(texts)
      .where(and(eq(texts.userId, userId), eq(texts.id, normalised.value.id)))
      .limit(1);
    if (existing) {
      accepted.texts.push(existing.id);
      if (!already) {
        existingIds.add(existing.id);
        usedBytes += estimateTextBytes(normalised.value);
      }
    }
  }

  const lookupBatch = (body.lookups ?? []).slice(0, SYNC_BATCH);
  for (const item of lookupBatch) {
    const normalised = normalizeLookupFields({
      ...(item ?? {}),
      edition: item?.edition ?? EDITION,
    });
    if (!normalised.ok) {
      rejected.push({
        kind: "lookup",
        id: typeof item?.id === "string" ? item.id : "",
        code: normalised.error.code,
        message: normalised.error.message,
      });
      continue;
    }

    const lookedUpAt = new Date(item?.lookedUpAt ?? "");
    if (Number.isNaN(lookedUpAt.getTime())) {
      rejected.push({
        kind: "lookup",
        id: normalised.value.id,
        code: "invalid_lookup",
        message: "That lookup could not be saved.",
      });
      continue;
    }

    try {
      await db
        .insert(lookups)
        .values({
          id: normalised.value.id,
          userId,
          language: normalised.value.language,
          edition: normalised.value.edition || EDITION,
          surface: normalised.value.surface,
          sentence: normalised.value.sentence,
          lemma: normalised.value.lemma,
          status: normalised.value.status,
          lookedUpAt,
          syncedAt,
        })
        .onConflictDoNothing();
    } catch (error) {
      const failure = limitFailureFromDbError(error) ?? {
        code: "db_constraint" as const,
        message: "Could not save because a size limit was exceeded.",
      };
      rejected.push({
        kind: "lookup",
        id: normalised.value.id,
        code: failure.code,
        message: failure.message,
      });
      continue;
    }

    const [existing] = await db
      .select({ id: lookups.id })
      .from(lookups)
      .where(
        and(eq(lookups.userId, userId), eq(lookups.id, normalised.value.id)),
      )
      .limit(1);
    if (existing) accepted.lookups.push(existing.id);
  }

  const contextBatch = (body.contexts ?? []).slice(0, SYNC_BATCH);
  for (const item of contextBatch) {
    const normalised = normalizeContextFields(item ?? {});
    if (!normalised.ok) {
      rejected.push({
        kind: "context",
        id: typeof item?.id === "string" ? item.id : "",
        code: normalised.error.code,
        message: normalised.error.message,
      });
      continue;
    }

    const createdAt = new Date(item?.createdAt ?? "");
    if (Number.isNaN(createdAt.getTime())) {
      rejected.push({
        kind: "context",
        id: normalised.value.id,
        code: "invalid_context",
        message: "That context sentence could not be saved.",
      });
      continue;
    }

    try {
      await db
        .insert(contexts)
        .values({
          id: normalised.value.id,
          userId,
          language: normalised.value.language,
          lemma: normalised.value.lemma,
          sentence: normalised.value.sentence,
          createdAt,
          syncedAt,
        })
        .onConflictDoNothing();
    } catch (error) {
      const failure = limitFailureFromDbError(error) ?? {
        code: "db_constraint" as const,
        message: "Could not save because a size limit was exceeded.",
      };
      rejected.push({
        kind: "context",
        id: normalised.value.id,
        code: failure.code,
        message: failure.message,
      });
      continue;
    }

    const [existing] = await db
      .select({ id: contexts.id })
      .from(contexts)
      .where(
        and(eq(contexts.userId, userId), eq(contexts.id, normalised.value.id)),
      )
      .limit(1);
    if (existing) accepted.contexts.push(existing.id);
  }

  const response: SyncPushResponse = {
    preferences: prefsPayload,
    accepted,
    rejected,
    syncedAt: syncedAt.toISOString(),
  };
  return NextResponse.json(response);
}

/** Delete a synced text or lookup for the current user. */
export async function DELETE(request: Request): Promise<Response> {
  const userId = await getSessionUserId();
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const url = new URL(request.url);
  const id = url.searchParams.get("id")?.trim();
  if (!id) {
    return NextResponse.json({ error: "Missing id" }, { status: 400 });
  }

  const kind = url.searchParams.get("kind")?.trim() || "text";
  if (kind !== "text" && kind !== "lookup") {
    return NextResponse.json({ error: "Invalid kind" }, { status: 400 });
  }

  const db = getSql();
  if (kind === "lookup") {
    await db
      .delete(lookups)
      .where(and(eq(lookups.userId, userId), eq(lookups.id, id)));
  } else {
    await db
      .delete(texts)
      .where(and(eq(texts.userId, userId), eq(texts.id, id)));
  }

  return NextResponse.json({ ok: true });
}
