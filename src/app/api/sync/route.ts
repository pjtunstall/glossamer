import {
  CONTEXT_MAX,
  EDITION,
  MAX_TITLE_CHARS,
  SYNC_BATCH,
  SYNC_TEXT_CHARS,
} from "@/lib/config";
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
  SyncTextPayload,
} from "@/lib/sync/types";
import { and, eq } from "drizzle-orm";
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

function clampTitle(title: string): string {
  return title.slice(0, MAX_TITLE_CHARS);
}

function isLookupStatus(value: unknown): value is "found" | "not_found" {
  return value === "found" || value === "not_found";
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

  let prefsPayload: SyncPreferencesPayload | null = null;

  if (body.preferences) {
    const language =
      typeof body.preferences.language === "string"
        ? body.preferences.language.slice(0, 32)
        : "?";
    const languageLabel =
      typeof body.preferences.languageLabel === "string" &&
      body.preferences.languageLabel.trim()
        ? body.preferences.languageLabel.slice(0, 120)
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

  const textBatch = (body.texts ?? []).slice(0, SYNC_BATCH);
  for (const item of textBatch) {
    if (!item || typeof item.id !== "string" || !item.id) continue;
    if (typeof item.content !== "string") continue;
    if (item.content.length > SYNC_TEXT_CHARS) continue;
    if (typeof item.title !== "string" || typeof item.language !== "string") {
      continue;
    }
    if (!item.title.trim()) continue;
    const languageLabel =
      typeof item.languageLabel === "string" ? item.languageLabel : item.language;
    const createdAt = new Date(item.createdAt);
    if (Number.isNaN(createdAt.getTime())) continue;

    await db
      .insert(texts)
      .values({
        id: item.id,
        userId,
        title: clampTitle(item.title),
        language: item.language.slice(0, 32),
        languageLabel: languageLabel.slice(0, 120),
        content: item.content,
        createdAt,
        syncedAt,
      })
      .onConflictDoNothing();

    // Acknowledge inserts and ids already on the server so the client can
    // clear local synced_at either way.
    const [existing] = await db
      .select({ id: texts.id })
      .from(texts)
      .where(and(eq(texts.userId, userId), eq(texts.id, item.id)))
      .limit(1);
    if (existing) accepted.texts.push(existing.id);
  }

  const lookupBatch = (body.lookups ?? []).slice(0, SYNC_BATCH);
  for (const item of lookupBatch) {
    if (!item || typeof item.id !== "string" || !item.id) continue;
    if (typeof item.surface !== "string" || typeof item.language !== "string") {
      continue;
    }
    if (!isLookupStatus(item.status)) continue;
    const lookedUpAt = new Date(item.lookedUpAt);
    if (Number.isNaN(lookedUpAt.getTime())) continue;

    await db
      .insert(lookups)
      .values({
        id: item.id,
        userId,
        language: item.language.slice(0, 32),
        edition:
          typeof item.edition === "string" && item.edition
            ? item.edition.slice(0, 16)
            : EDITION,
        surface: item.surface.slice(0, 500),
        sentence:
          typeof item.sentence === "string"
            ? item.sentence.slice(0, CONTEXT_MAX * 2)
            : "",
        lemma:
          typeof item.lemma === "string" ? item.lemma.slice(0, 500) : null,
        status: item.status,
        lookedUpAt,
        syncedAt,
      })
      .onConflictDoNothing();

    const [existing] = await db
      .select({ id: lookups.id })
      .from(lookups)
      .where(and(eq(lookups.userId, userId), eq(lookups.id, item.id)))
      .limit(1);
    if (existing) accepted.lookups.push(existing.id);
  }

  const contextBatch = (body.contexts ?? []).slice(0, SYNC_BATCH);
  for (const item of contextBatch) {
    if (!item || typeof item.id !== "string" || !item.id) continue;
    if (
      typeof item.language !== "string" ||
      typeof item.lemma !== "string" ||
      typeof item.sentence !== "string"
    ) {
      continue;
    }
    const sentence = item.sentence.trim().slice(0, CONTEXT_MAX);
    if (!sentence || !item.lemma) continue;
    const createdAt = new Date(item.createdAt);
    if (Number.isNaN(createdAt.getTime())) continue;

    await db
      .insert(contexts)
      .values({
        id: item.id,
        userId,
        language: item.language.slice(0, 32),
        lemma: item.lemma.slice(0, 500),
        sentence,
        createdAt,
        syncedAt,
      })
      .onConflictDoNothing();

    const [existing] = await db
      .select({ id: contexts.id })
      .from(contexts)
      .where(and(eq(contexts.userId, userId), eq(contexts.id, item.id)))
      .limit(1);
    if (existing) accepted.contexts.push(existing.id);
  }

  const response: SyncPushResponse = {
    preferences: prefsPayload,
    accepted,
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
