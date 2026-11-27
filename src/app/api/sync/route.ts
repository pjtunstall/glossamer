import { EDITION, SYNC_BATCH, SYNC_MAX_BODY_BYTES } from "@/lib/config";
import { conflictMessage, dbConstraintMessage } from "@/lib/limitMessages";
import { clampLookupChain } from "@/lib/lookup/chain";
import { preferencePushVerdict } from "@/lib/preferences/reconcile";
import { limitFailureFromDbError } from "@/lib/server/dbErrors";
import { allowSyncRequest } from "@/lib/server/inboundLimit";
import { getSql } from "@/lib/server/postgres";
import { readJsonLimited, RequestBodyError } from "@/lib/server/readJson";
import { mutationOriginAllowed } from "@/lib/server/sameOrigin";
import {
  contexts,
  deletions,
  lookups,
  preferences,
  texts,
} from "@/lib/server/schema";
import { getSessionUserId } from "@/lib/server/session";
import { sliceDeletionPage, sliceIdPage } from "@/lib/sync/paging";
import {
  insertAgainstTombstone,
  sameContextBody,
  sameLookupInsert,
  sameTextInsert,
  syncDeleteRequest,
  tombstoneIdsForPush,
} from "@/lib/sync/protocol";
import { replacementQuota } from "@/lib/sync/textReplace";
import type {
  PreferencePushStatus,
  SyncContextPayload,
  SyncDeletionPayload,
  SyncLookupPayload,
  SyncPreferencesPayload,
  SyncPullResponse,
  SyncPushRequest,
  SyncPushResponse,
  SyncRejection,
  SyncTextPayload,
  SyncTextReplacement,
} from "@/lib/sync/types";
import {
  clampLanguage,
  clampLanguageLabel,
  clampLemma,
  clampTitle,
  estimateTextBytes,
  isValidId,
  normalizeContextFields,
  normalizeLookupFields,
  normalizeTextFields,
  quotaWouldExceed,
} from "@/lib/validateLimits";
import { and, eq, inArray, or, sql } from "drizzle-orm";
import { NextResponse } from "next/server";

function syncJson(body: unknown, status = 200): Response {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}

function asPrefs(
  row: typeof preferences.$inferSelect | undefined,
): SyncPreferencesPayload | null {
  if (!row) return null;
  return {
    language: row.language,
    languageLabel: row.languageLabel,
    highlighting: row.highlighting,
    updatedAt: row.updatedAt.toISOString(),
  };
}

class TextReplaceRefusal extends Error {
  readonly rejection: SyncRejection;

  constructor(rejection: SyncRejection) {
    super(rejection.message);
    this.name = "TextReplaceRefusal";
    this.rejection = rejection;
  }
}

function asReplaceRefusal(error: unknown): SyncRejection | null {
  if (error instanceof TextReplaceRefusal) return error.rejection;
  if (error && typeof error === "object" && "cause" in error) {
    return asReplaceRefusal((error as { cause: unknown }).cause);
  }
  return null;
}

/** Tombstone `oldId` and insert the new text, or roll both back. */
async function applyTextReplacement(
  db: ReturnType<typeof getSql>,
  userId: string,
  syncedAt: Date,
  item: SyncTextReplacement | undefined,
): Promise<
  | { ok: true; oldId: string; newId: string }
  | { ok: false; rejection: SyncRejection }
> {
  const oldId = typeof item?.oldId === "string" ? item.oldId : "";
  const raw = item?.text;
  const normalised = normalizeTextFields({
    id: raw?.id,
    title: raw?.title,
    language: raw?.language,
    languageLabel: raw?.languageLabel,
    content: raw?.content,
  });
  const rejectId = normalised.ok
    ? normalised.value.id
    : typeof raw?.id === "string"
      ? raw.id
      : "";
  if (!normalised.ok) {
    return {
      ok: false,
      rejection: {
        kind: "text",
        id: rejectId,
        code: normalised.error.code,
        message: normalised.error.message,
      },
    };
  }
  if (!isValidId(oldId) || oldId === normalised.value.id) {
    return {
      ok: false,
      rejection: {
        kind: "text",
        id: normalised.value.id,
        code: "invalid_text",
        message: "That text could not be saved.",
      },
    };
  }
  const createdAt = new Date(raw?.createdAt ?? "");
  if (Number.isNaN(createdAt.getTime())) {
    return {
      ok: false,
      rejection: {
        kind: "text",
        id: normalised.value.id,
        code: "invalid_text",
        message: "That text could not be saved.",
      },
    };
  }

  try {
    await db.transaction(async (tx) => {
      const rows = await tx
        .select({
          id: texts.id,
          title: texts.title,
          language: texts.language,
          languageLabel: texts.languageLabel,
          content: texts.content,
        })
        .from(texts)
        .where(eq(texts.userId, userId));
      let usedBytes = 0;
      let oldRow: (typeof rows)[number] | undefined;
      let newRow: (typeof rows)[number] | undefined;
      for (const row of rows) {
        usedBytes += estimateTextBytes(row);
        if (row.id === oldId) oldRow = row;
        if (row.id === normalised.value.id) newRow = row;
      }
      if (newRow && !sameTextInsert(newRow, normalised.value)) {
        throw new TextReplaceRefusal({
          kind: "text",
          id: normalised.value.id,
          code: "conflict",
          message: conflictMessage(),
        });
      }
      if (!newRow) {
        const quota = replacementQuota({
          usedBytes,
          oldBytes: oldRow ? estimateTextBytes(oldRow) : 0,
          oldPresent: Boolean(oldRow),
          newBytes: estimateTextBytes(normalised.value),
          newPresent: false,
        });
        if (quota) {
          throw new TextReplaceRefusal({
            kind: "text",
            id: normalised.value.id,
            code: quota.code,
            message: quota.message,
          });
        }
      }
      await tx
        .delete(texts)
        .where(and(eq(texts.userId, userId), eq(texts.id, oldId)));
      await tx
        .insert(deletions)
        .values({ userId, kind: "text", id: oldId, deletedAt: syncedAt })
        .onConflictDoNothing();
      if (!newRow) {
        await tx.insert(texts).values({
          id: normalised.value.id,
          userId,
          title: normalised.value.title,
          language: normalised.value.language,
          languageLabel: normalised.value.languageLabel,
          content: normalised.value.content,
          createdAt,
          syncedAt,
        });
      }
      const [stored] = await tx
        .select({
          language: texts.language,
          languageLabel: texts.languageLabel,
          content: texts.content,
        })
        .from(texts)
        .where(
          and(eq(texts.userId, userId), eq(texts.id, normalised.value.id)),
        )
        .limit(1);
      if (!stored || !sameTextInsert(stored, normalised.value)) {
        throw new TextReplaceRefusal({
          kind: "text",
          id: normalised.value.id,
          code: "conflict",
          message: conflictMessage(),
        });
      }
    });
  } catch (error) {
    const refusal = asReplaceRefusal(error);
    if (refusal) return { ok: false, rejection: refusal };
    const failure = limitFailureFromDbError(error) ?? {
      code: "db_constraint" as const,
      message: dbConstraintMessage(),
    };
    return {
      ok: false,
      rejection: {
        kind: "text",
        id: normalised.value.id,
        code: failure.code,
        message: failure.message,
      },
    };
  }

  return { ok: true, oldId, newId: normalised.value.id };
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

function queryFlag(url: URL, name: string): boolean {
  return url.searchParams.get(name) === "1";
}

function queryCursor(url: URL, name: string): string | null {
  const value = url.searchParams.get(name);
  return value && value.length > 0 ? value : null;
}

function refuseMutation(request: Request): Response | null {
  if (!mutationOriginAllowed(request)) {
    return syncJson({ error: "Forbidden" }, 403);
  }
  return null;
}

export async function GET(request: Request): Promise<Response> {
  const userId = await getSessionUserId();
  if (!userId) {
    return syncJson({ error: "Unauthorized" }, 401);
  }
  if (!allowSyncRequest(userId)) {
    return syncJson(
      { error: "Too many requests. Try again in a moment." },
      429,
    );
  }

  const url = new URL(request.url);
  const db = getSql();
  const [prefsRow] = await db
    .select()
    .from(preferences)
    .where(eq(preferences.userId, userId))
    .limit(1);

  const prefs = asPrefs(prefsRow);
  const limit = SYNC_BATCH;

  const textsAfter = queryCursor(url, "textsAfter");
  const lookupsAfter = queryCursor(url, "lookupsAfter");
  const contextsAfter = queryCursor(url, "contextsAfter");
  const deletionsAfterKind = queryCursor(url, "deletionsAfterKind");
  const deletionsAfterId = queryCursor(url, "deletionsAfterId");
  const deletionCursor =
    deletionsAfterKind === "text" ||
    deletionsAfterKind === "lookup" ||
    deletionsAfterKind === "context"
      ? deletionsAfterId
        ? { kind: deletionsAfterKind, id: deletionsAfterId }
        : null
      : null;

  const [textFetched, lookupFetched, contextFetched, deletionFetched] =
    await Promise.all([
      queryFlag(url, "textsDone")
        ? Promise.resolve([])
        : db
            .select()
            .from(texts)
            .where(
              textsAfter
                ? and(
                    eq(texts.userId, userId),
                    sql`${texts.id} COLLATE "C" > ${textsAfter}`,
                  )
                : eq(texts.userId, userId),
            )
            .orderBy(sql`${texts.id} COLLATE "C" ASC`)
            .limit(limit + 1),
      queryFlag(url, "lookupsDone")
        ? Promise.resolve([])
        : db
            .select()
            .from(lookups)
            .where(
              lookupsAfter
                ? and(
                    eq(lookups.userId, userId),
                    sql`${lookups.id} COLLATE "C" > ${lookupsAfter}`,
                  )
                : eq(lookups.userId, userId),
            )
            .orderBy(sql`${lookups.id} COLLATE "C" ASC`)
            .limit(limit + 1),
      queryFlag(url, "contextsDone")
        ? Promise.resolve([])
        : db
            .select()
            .from(contexts)
            .where(
              contextsAfter
                ? and(
                    eq(contexts.userId, userId),
                    sql`${contexts.id} COLLATE "C" > ${contextsAfter}`,
                  )
                : eq(contexts.userId, userId),
            )
            .orderBy(sql`${contexts.id} COLLATE "C" ASC`)
            .limit(limit + 1),
      queryFlag(url, "deletionsDone")
        ? Promise.resolve([])
        : db
            .select()
            .from(deletions)
            .where(
              deletionCursor
                ? and(
                    eq(deletions.userId, userId),
                    or(
                      sql`${deletions.kind} COLLATE "C" > ${deletionCursor.kind}`,
                      and(
                        eq(deletions.kind, deletionCursor.kind),
                        sql`${deletions.id} COLLATE "C" > ${deletionCursor.id}`,
                      ),
                    ),
                  )
                : eq(deletions.userId, userId),
            )
            .orderBy(
              sql`${deletions.kind} COLLATE "C" ASC`,
              sql`${deletions.id} COLLATE "C" ASC`,
            )
            .limit(limit + 1),
    ]);

  const textPage = queryFlag(url, "textsDone")
    ? { rows: [], done: true, next: null }
    : sliceIdPage(textFetched, limit);
  const lookupPage = queryFlag(url, "lookupsDone")
    ? { rows: [], done: true, next: null }
    : sliceIdPage(lookupFetched, limit);
  const contextPage = queryFlag(url, "contextsDone")
    ? { rows: [], done: true, next: null }
    : sliceIdPage(contextFetched, limit);
  const deletionPage = queryFlag(url, "deletionsDone")
    ? { rows: [], done: true, next: null }
    : sliceDeletionPage(deletionFetched, limit);

  const body: SyncPullResponse = {
    preferences: prefs,
    texts: textPage.rows.map(
      (row): SyncTextPayload => ({
        id: row.id,
        title: row.title,
        language: row.language,
        languageLabel: row.languageLabel,
        content: row.content,
        createdAt: row.createdAt.toISOString(),
      }),
    ),
    lookups: lookupPage.rows.map(
      (row): SyncLookupPayload => ({
        id: row.id,
        language: row.language,
        edition: row.edition,
        surface: row.surface,
        sentence: row.sentence,
        lemma: row.lemma,
        status: row.status === "not_found" ? "not_found" : "found",
        lookedUpAt: row.lookedUpAt.toISOString(),
        ...(row.chain && row.chain.length > 0 ? { chain: row.chain } : {}),
      }),
    ),
    contexts: contextPage.rows.map(
      (row): SyncContextPayload => ({
        id: row.id,
        language: row.language,
        lemma: row.lemma,
        sentence: row.sentence,
        createdAt: row.createdAt.toISOString(),
      }),
    ),
    deletions: deletionPage.rows.flatMap((row): SyncDeletionPayload[] => {
      if (
        row.kind !== "text" &&
        row.kind !== "lookup" &&
        row.kind !== "context"
      ) {
        return [];
      }
      return [
        {
          kind: row.kind,
          id: row.id,
          deletedAt: row.deletedAt.toISOString(),
        },
      ];
    }),
    page: {
      texts: queryFlag(url, "textsDone")
        ? { done: true, next: null }
        : { done: textPage.done, next: textPage.next },
      lookups: queryFlag(url, "lookupsDone")
        ? { done: true, next: null }
        : { done: lookupPage.done, next: lookupPage.next },
      contexts: queryFlag(url, "contextsDone")
        ? { done: true, next: null }
        : { done: contextPage.done, next: contextPage.next },
      deletions: queryFlag(url, "deletionsDone")
        ? { done: true, next: null }
        : { done: deletionPage.done, next: deletionPage.next },
    },
  };

  return syncJson(body);
}

export async function POST(request: Request): Promise<Response> {
  const blocked = refuseMutation(request);
  if (blocked) return blocked;

  const userId = await getSessionUserId();
  if (!userId) {
    return syncJson({ error: "Unauthorized" }, 401);
  }
  if (!allowSyncRequest(userId)) {
    return syncJson(
      { error: "Too many requests. Try again in a moment." },
      429,
    );
  }

  let body: SyncPushRequest;
  try {
    body = (await readJsonLimited(
      request,
      SYNC_MAX_BODY_BYTES,
    )) as SyncPushRequest;
  } catch (error) {
    if (error instanceof RequestBodyError) {
      return syncJson({ error: error.message }, error.status);
    }
    return syncJson({ error: "Invalid JSON" }, 400);
  }

  const db = getSql();
  const syncedAt = new Date();
  const rejected: SyncRejection[] = [];

  let prefsPayload: SyncPreferencesPayload | null = null;
  let preferencesStatus: PreferencePushStatus = "unchanged";

  if (body.preferences) {
    const [existing] = await db
      .select()
      .from(preferences)
      .where(eq(preferences.userId, userId))
      .limit(1);
    const clientUpdatedAt =
      typeof body.preferences.updatedAt === "string"
        ? body.preferences.updatedAt
        : null;
    const verdict = preferencePushVerdict(
      clientUpdatedAt,
      existing ? existing.updatedAt.toISOString() : null,
    );

    if (verdict === "reject" && existing) {
      prefsPayload = asPrefs(existing);
      preferencesStatus = "rejected";
    } else {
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

      prefsPayload = {
        language,
        languageLabel,
        highlighting,
        updatedAt: syncedAt.toISOString(),
      };
      preferencesStatus = "updated";
    }
  } else {
    const [existing] = await db
      .select()
      .from(preferences)
      .where(eq(preferences.userId, userId))
      .limit(1);
    prefsPayload = asPrefs(existing);
  }

  const accepted = {
    texts: [] as string[],
    lookups: [] as string[],
    contexts: [] as string[],
    deletions: [] as { kind: "text" | "lookup" | "context"; id: string }[],
    titleUpdates: [] as string[],
    lookupUpdates: [] as string[],
  };
  const suppressed = {
    texts: [] as string[],
    lookups: [] as string[],
    contexts: [] as string[],
  };
  const settled = {
    contexts: [] as { droppedId: string; canonicalId: string }[],
  };

  const replacementItems = (body.textReplacements ?? []).slice(0, SYNC_BATCH);
  const replacementOldIds = new Set<string>();
  const replacementNewIds = new Set<string>();
  for (const item of replacementItems) {
    if (isValidId(item?.oldId)) replacementOldIds.add(item.oldId);
    if (isValidId(item?.text?.id)) replacementNewIds.add(item.text.id);
  }

  for (const item of (body.deletions ?? []).slice(0, SYNC_BATCH)) {
    const kind = item?.kind;
    const id = typeof item?.id === "string" ? item.id : "";
    if (
      (kind !== "text" && kind !== "lookup" && kind !== "context") ||
      !isValidId(id)
    ) {
      continue;
    }
    if (kind === "text" && replacementOldIds.has(id)) continue;
    const deletedAt = new Date(item?.deletedAt ?? "");
    const when = Number.isNaN(deletedAt.getTime()) ? syncedAt : deletedAt;
    if (kind === "text") {
      await db
        .delete(texts)
        .where(and(eq(texts.userId, userId), eq(texts.id, id)));
    } else if (kind === "lookup") {
      await db
        .delete(lookups)
        .where(and(eq(lookups.userId, userId), eq(lookups.id, id)));
    } else {
      await db
        .delete(contexts)
        .where(and(eq(contexts.userId, userId), eq(contexts.id, id)));
    }
    await db
      .insert(deletions)
      .values({ userId, kind, id, deletedAt: when })
      .onConflictDoNothing();
    accepted.deletions.push({ kind, id });
  }

  for (const item of replacementItems) {
    const result = await applyTextReplacement(db, userId, syncedAt, item);
    if (!result.ok) {
      rejected.push(result.rejection);
      continue;
    }
    accepted.texts.push(result.newId);
    accepted.deletions.push({ kind: "text", id: result.oldId });
  }

  const tombstoneIds = tombstoneIdsForPush({
    deletions: (body.deletions ?? []).slice(0, SYNC_BATCH),
    texts: (body.texts ?? []).slice(0, SYNC_BATCH),
    lookups: (body.lookups ?? []).slice(0, SYNC_BATCH),
    contexts: (body.contexts ?? []).slice(0, SYNC_BATCH),
    lookupUpdates: (body.lookupUpdates ?? []).slice(0, SYNC_BATCH),
    titleUpdates: (body.titleUpdates ?? []).slice(0, SYNC_BATCH),
    textReplacements: replacementItems,
  });
  const tombstoneRows =
    tombstoneIds.length === 0
      ? []
      : await db
          .select({ kind: deletions.kind, id: deletions.id })
          .from(deletions)
          .where(
            and(
              eq(deletions.userId, userId),
              inArray(deletions.id, tombstoneIds),
            ),
          );
  const deadTexts = new Set(
    tombstoneRows.filter((row) => row.kind === "text").map((row) => row.id),
  );
  const deadLookups = new Set(
    tombstoneRows.filter((row) => row.kind === "lookup").map((row) => row.id),
  );
  const deadContexts = new Set(
    tombstoneRows.filter((row) => row.kind === "context").map((row) => row.id),
  );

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

    if (replacementNewIds.has(normalised.value.id)) continue;

    if (insertAgainstTombstone(normalised.value.id, deadTexts) === "suppress") {
      suppressed.texts.push(normalised.value.id);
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
        message: dbConstraintMessage(),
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
      .select({
        id: texts.id,
        language: texts.language,
        languageLabel: texts.languageLabel,
        content: texts.content,
      })
      .from(texts)
      .where(and(eq(texts.userId, userId), eq(texts.id, normalised.value.id)))
      .limit(1);
    if (!existing) continue;
    if (!sameTextInsert(existing, normalised.value)) {
      rejected.push({
        kind: "text",
        id: normalised.value.id,
        code: "conflict",
        message: conflictMessage(),
      });
      continue;
    }
    accepted.texts.push(existing.id);
    if (!already) {
      existingIds.add(existing.id);
      usedBytes += estimateTextBytes(normalised.value);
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

    if (
      insertAgainstTombstone(normalised.value.id, deadLookups) === "suppress"
    ) {
      suppressed.lookups.push(normalised.value.id);
      continue;
    }

    const chain = clampLookupChain(item?.chain);
    const storedChain = chain.length > 0 ? chain : null;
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
          chain: storedChain,
          lookedUpAt,
          syncedAt,
        })
        .onConflictDoNothing();
    } catch (error) {
      const failure = limitFailureFromDbError(error) ?? {
        code: "db_constraint" as const,
        message: dbConstraintMessage(),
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
      .where(
        and(eq(lookups.userId, userId), eq(lookups.id, normalised.value.id)),
      )
      .limit(1);
    if (!existing) continue;
    if (
      !sameLookupInsert(existing, {
        ...normalised.value,
        chain: storedChain,
      })
    ) {
      rejected.push({
        kind: "lookup",
        id: normalised.value.id,
        code: "conflict",
        message: conflictMessage(),
      });
      continue;
    }
    accepted.lookups.push(existing.id);
  }

  for (const item of (body.lookupUpdates ?? []).slice(0, SYNC_BATCH)) {
    const id = typeof item?.id === "string" ? item.id : "";
    if (!isValidId(id)) continue;
    if (insertAgainstTombstone(id, deadLookups) === "suppress") {
      suppressed.lookups.push(id);
      continue;
    }
    const chain = clampLookupChain(item?.chain);
    const lemma =
      typeof item?.lemma === "string" && item.lemma.trim()
        ? clampLemma(item.lemma)
        : null;
    const updated = await db
      .update(lookups)
      .set({
        status: "found",
        lemma,
        chain: chain.length > 0 ? chain : null,
      })
      .where(
        and(
          eq(lookups.userId, userId),
          eq(lookups.id, id),
          eq(lookups.status, "not_found"),
        ),
      )
      .returning({ id: lookups.id });
    if (updated.length > 0) {
      accepted.lookupUpdates.push(id);
      continue;
    }
    const [already] = await db
      .select({ status: lookups.status })
      .from(lookups)
      .where(and(eq(lookups.userId, userId), eq(lookups.id, id)))
      .limit(1);
    if (already?.status === "found") accepted.lookupUpdates.push(id);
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

    if (
      insertAgainstTombstone(normalised.value.id, deadContexts) === "suppress"
    ) {
      suppressed.contexts.push(normalised.value.id);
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
        message: dbConstraintMessage(),
      };
      rejected.push({
        kind: "context",
        id: normalised.value.id,
        code: failure.code,
        message: failure.message,
      });
      continue;
    }

    const [byId] = await db
      .select({
        id: contexts.id,
        language: contexts.language,
        lemma: contexts.lemma,
        sentence: contexts.sentence,
      })
      .from(contexts)
      .where(
        and(eq(contexts.userId, userId), eq(contexts.id, normalised.value.id)),
      )
      .limit(1);
    if (byId) {
      if (!sameContextBody(byId, normalised.value)) {
        rejected.push({
          kind: "context",
          id: normalised.value.id,
          code: "conflict",
          message: conflictMessage(),
        });
        continue;
      }
      accepted.contexts.push(byId.id);
      continue;
    }
    const [bySentence] = await db
      .select({ id: contexts.id })
      .from(contexts)
      .where(
        and(
          eq(contexts.userId, userId),
          eq(contexts.language, normalised.value.language),
          eq(contexts.lemma, normalised.value.lemma),
          eq(contexts.sentence, normalised.value.sentence),
        ),
      )
      .limit(1);
    if (bySentence) {
      settled.contexts.push({
        droppedId: normalised.value.id,
        canonicalId: bySentence.id,
      });
      continue;
    }
    rejected.push({
      kind: "context",
      id: normalised.value.id,
      code: "db_constraint",
      message: dbConstraintMessage(),
    });
  }

  for (const item of (body.titleUpdates ?? []).slice(0, SYNC_BATCH)) {
    const id = typeof item?.id === "string" ? item.id : "";
    if (!isValidId(id) || typeof item?.title !== "string") continue;
    if (insertAgainstTombstone(id, deadTexts) === "suppress") {
      suppressed.texts.push(id);
      continue;
    }
    const title = clampTitle(item.title.trim());
    if (!title) continue;
    const updated = await db
      .update(texts)
      .set({ title })
      .where(and(eq(texts.userId, userId), eq(texts.id, id)))
      .returning({ id: texts.id });
    if (updated.length > 0) accepted.titleUpdates.push(id);
  }

  const response: SyncPushResponse = {
    preferences: prefsPayload,
    preferencesStatus,
    accepted,
    suppressed,
    settled,
    rejected,
    syncedAt: syncedAt.toISOString(),
  };
  return syncJson(response);
}

/** Delete a synced text or lookup for the current user. */
export async function DELETE(request: Request): Promise<Response> {
  const blocked = refuseMutation(request);
  if (blocked) return blocked;

  const userId = await getSessionUserId();
  if (!userId) {
    return syncJson({ error: "Unauthorized" }, 401);
  }
  if (!allowSyncRequest(userId)) {
    return syncJson(
      { error: "Too many requests. Try again in a moment." },
      429,
    );
  }

  const url = new URL(request.url);
  const parsed = syncDeleteRequest(
    url.searchParams.get("kind"),
    url.searchParams.get("id"),
  );
  if (!parsed.ok) {
    return syncJson({ error: parsed.error }, parsed.status);
  }
  const { kind, id } = parsed;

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
  await db
    .insert(deletions)
    .values({ userId, kind, id, deletedAt: new Date() })
    .onConflictDoNothing();

  return syncJson({ ok: true });
}
