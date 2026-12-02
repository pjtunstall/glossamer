import { EDITION, SYNC_BATCH, SYNC_MAX_BODY_BYTES } from "@/lib/config";
import { allocateUniqueTitle } from "@/lib/db/titles";
import { dbConstraintMessage } from "@/lib/limitMessages";
import { clampLookupChain } from "@/lib/lookup/chain";
import { normalizePalette } from "@/lib/palette";
import { preferencePushVerdict } from "@/lib/preferences/reconcile";
import { limitFailureFromDbError } from "@/lib/server/dbErrors";
import { allowSyncRequest } from "@/lib/server/inboundLimit";
import { getSql } from "@/lib/server/postgres";
import { readJsonLimited, RequestBodyError } from "@/lib/server/readJson";
import { mutationOriginAllowed } from "@/lib/server/sameOrigin";
import {
  accountSync,
  contexts,
  deletions,
  lookups,
  preferences,
  texts,
} from "@/lib/server/schema";
import { getSessionUserId } from "@/lib/server/session";
import { contextId } from "@/lib/sync/contextId";
import {
  needsCompactedResync,
  parseFullParam,
  parseSinceParam,
  sliceDeltaByRev,
} from "@/lib/sync/paging";
import { decideTextPush, tombstoneIdsForPush } from "@/lib/sync/protocol";
import type {
  PreferencePushStatus,
  SyncAcceptedItem,
  SyncForkedText,
  SyncPreferencesPayload,
  SyncPullContextPayload,
  SyncPullDeletionPayload,
  SyncPullLookupPayload,
  SyncPullResponse,
  SyncPullTextPayload,
  SyncPushRequest,
  SyncPushResponse,
  SyncRejection,
} from "@/lib/sync/types";
import {
  clampLanguage,
  clampLanguageLabel,
  estimateTextBytes,
  isValidId,
  normalizeContextFields,
  normalizeLookupFields,
  normalizeTextFields,
  quotaWouldExceed,
} from "@/lib/validateLimits";
import { and, asc, eq, gt, inArray, sql } from "drizzle-orm";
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
    palette: normalizePalette(row.palette),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function asPullText(row: typeof texts.$inferSelect): SyncPullTextPayload {
  return {
    id: row.id,
    title: row.title,
    language: row.language,
    languageLabel: row.languageLabel,
    content: row.content,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    rev: row.rev,
  };
}

function parseBaseRev(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    return 0;
  }
  return value;
}

export async function GET(request: Request): Promise<Response> {
  const userId = await getSessionUserId();
  if (!userId) {
    return syncJson({ error: "Unauthorized" }, 401);
  }
  if (!(await allowSyncRequest(userId))) {
    return syncJson(
      { error: "Too many requests. Try again in a moment." },
      429,
    );
  }

  const url = new URL(request.url);
  const since = parseSinceParam(url.searchParams.get("since"));
  const fullPull = parseFullParam(url.searchParams.get("full"));
  const limit = SYNC_BATCH;
  const db = getSql();

  const [[syncState], [prefsRow]] = await Promise.all([
    db
      .select()
      .from(accountSync)
      .where(eq(accountSync.userId, userId))
      .limit(1),
    db
      .select()
      .from(preferences)
      .where(eq(preferences.userId, userId))
      .limit(1),
  ]);

  const accountEpoch = syncState?.accountEpoch ?? 1;
  const serverLastRev = syncState?.lastRev ?? 0;
  const tombstoneFloorRev = syncState?.tombstoneFloorRev ?? 0;
  const prefs = asPrefs(prefsRow);

  if (needsCompactedResync(since, tombstoneFloorRev, fullPull)) {
    const resync: SyncPullResponse = {
      accountEpoch,
      resyncRequired: true,
      preferences: prefs,
      texts: [],
      lookups: [],
      contexts: [],
      deletions: [],
      cursor: 0,
      done: false,
    };
    return syncJson(resync);
  }

  if (since >= serverLastRev && serverLastRev > 0) {
    const empty: SyncPullResponse = {
      accountEpoch,
      preferences: prefs,
      texts: [],
      lookups: [],
      contexts: [],
      deletions: [],
      cursor: serverLastRev,
      done: true,
    };
    return syncJson(empty);
  }

  const [textFetched, lookupFetched, contextFetched, deletionFetched] =
    await Promise.all([
      db
        .select()
        .from(texts)
        .where(and(eq(texts.userId, userId), gt(texts.rev, since)))
        .orderBy(asc(texts.rev), asc(texts.id))
        .limit(limit + 1),
      db
        .select()
        .from(lookups)
        .where(and(eq(lookups.userId, userId), gt(lookups.rev, since)))
        .orderBy(asc(lookups.rev), asc(lookups.id))
        .limit(limit + 1),
      db
        .select()
        .from(contexts)
        .where(and(eq(contexts.userId, userId), gt(contexts.rev, since)))
        .orderBy(asc(contexts.rev), asc(contexts.id))
        .limit(limit + 1),
      db
        .select()
        .from(deletions)
        .where(and(eq(deletions.userId, userId), gt(deletions.rev, since)))
        .orderBy(asc(deletions.rev), asc(deletions.kind), asc(deletions.id))
        .limit(limit + 1),
    ]);

  const sliced = sliceDeltaByRev({
    since,
    limit,
    serverLastRev,
    texts: textFetched,
    lookups: lookupFetched,
    contexts: contextFetched,
    deletions: deletionFetched,
  });

  const body: SyncPullResponse = {
    accountEpoch,
    preferences: prefs,
    texts: sliced.texts.map(asPullText),
    lookups: sliced.lookups.map(
      (row): SyncPullLookupPayload => ({
        id: row.id,
        language: row.language,
        edition: row.edition,
        surface: row.surface,
        sentence: row.sentence,
        lemma: row.lemma,
        status: row.status === "not_found" ? "not_found" : "found",
        lookedUpAt: row.lookedUpAt.toISOString(),
        ...(row.chain && row.chain.length > 0 ? { chain: row.chain } : {}),
        rev: row.rev,
      }),
    ),
    contexts: sliced.contexts.map(
      (row): SyncPullContextPayload => ({
        id: row.id,
        language: row.language,
        lemma: row.lemma,
        sentence: row.sentence,
        createdAt: row.createdAt.toISOString(),
        rev: row.rev,
      }),
    ),
    deletions: sliced.deletions.flatMap((row): SyncPullDeletionPayload[] => {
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
          rev: row.rev,
        },
      ];
    }),
    cursor: sliced.cursor,
    done: sliced.done,
  };

  return syncJson(body);
}

export async function POST(request: Request): Promise<Response> {
  if (!mutationOriginAllowed(request)) {
    return syncJson({ error: "Forbidden" }, 403);
  }

  const userId = await getSessionUserId();
  if (!userId) {
    return syncJson({ error: "Unauthorized" }, 401);
  }
  if (!(await allowSyncRequest(userId))) {
    return syncJson(
      { error: "Too many requests. Try again in a moment." },
      429,
    );
  }

  let body: SyncPushRequest;
  try {
    const parsed = await readJsonLimited(request, SYNC_MAX_BODY_BYTES);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return syncJson({ error: "Invalid JSON" }, 400);
    }
    body = parsed as SyncPushRequest;
  } catch (error) {
    if (error instanceof RequestBodyError) {
      return syncJson({ error: error.message }, error.status);
    }
    return syncJson({ error: "Invalid JSON" }, 400);
  }

  const db = getSql();
  const syncedAt = new Date();
  const clientEpoch =
    typeof body.accountEpoch === "number" &&
    Number.isSafeInteger(body.accountEpoch) &&
    body.accountEpoch >= 1
      ? body.accountEpoch
      : null;
  const clientCursor =
    typeof body.cursor === "number" &&
    Number.isSafeInteger(body.cursor) &&
    body.cursor >= 0
      ? body.cursor
      : null;

  const response = await db.transaction(async (tx): Promise<SyncPushResponse> => {
    await tx
      .insert(accountSync)
      .values({ userId, accountEpoch: 1, lastRev: 0 })
      .onConflictDoNothing();

    const lockedResult = await tx.execute<{
      account_epoch: number;
      last_rev: number;
    }>(
      sql`SELECT account_epoch, last_rev FROM account_sync WHERE user_id = ${userId} FOR UPDATE`,
    );
    const lockedRow = lockedResult.rows[0];
    const currentEpoch = Number(lockedRow?.account_epoch ?? 1);
    const revBefore = lockedRow?.last_rev ?? 0;
    let currentRev = revBefore;
    const nextRev = () => {
      currentRev += 1;
      return currentRev;
    };

    const [initialPrefs] = await tx
      .select()
      .from(preferences)
      .where(eq(preferences.userId, userId))
      .limit(1);

    if (clientEpoch !== null && clientEpoch !== currentEpoch) {
      return {
        accountEpoch: currentEpoch,
        epochMismatch: true,
        preferences: asPrefs(initialPrefs),
        preferencesStatus: "unchanged",
        accepted: { texts: [], lookups: [], contexts: [], deletions: [] },
        suppressed: { texts: [], lookups: [], contexts: [] },
        forked: [],
        rejected: [],
        cursor: revBefore,
        canAdvanceCursor: false,
        syncedAt: syncedAt.toISOString(),
      };
    }

    let preferencesStatus: PreferencePushStatus = "unchanged";
    let prefsPayload: SyncPreferencesPayload | null = asPrefs(initialPrefs);

    if (body.preferences) {
      const clientUpdatedAt =
        typeof body.preferences.updatedAt === "string"
          ? body.preferences.updatedAt
          : null;
      const verdict = preferencePushVerdict(
        initialPrefs ? initialPrefs.updatedAt.toISOString() : null,
        clientUpdatedAt,
      );
      if (verdict === "reject") {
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
        const palette =
          body.preferences.palette == null
            ? normalizePalette(initialPrefs?.palette)
            : normalizePalette(body.preferences.palette);

        await tx
          .insert(preferences)
          .values({
            userId,
            language,
            languageLabel,
            highlighting,
            palette,
            updatedAt: syncedAt,
          })
          .onConflictDoUpdate({
            target: preferences.userId,
            set: {
              language,
              languageLabel,
              highlighting,
              palette,
              updatedAt: syncedAt,
            },
          });

        prefsPayload = {
          language,
          languageLabel,
          highlighting,
          palette,
          updatedAt: syncedAt.toISOString(),
        };
        preferencesStatus = "updated";
      }
    }

    const accepted = {
      texts: [] as SyncAcceptedItem[],
      lookups: [] as SyncAcceptedItem[],
      contexts: [] as SyncAcceptedItem[],
      deletions: [] as {
        kind: "text" | "lookup" | "context";
        id: string;
        rev: number;
      }[],
    };
    const suppressed = {
      texts: [] as string[],
      lookups: [] as string[],
      contexts: [] as string[],
    };
    const forked: SyncForkedText[] = [];
    const rejected: SyncRejection[] = [];

    // 1. Deletions
    const deletionBatch = (body.deletions ?? []).slice(0, SYNC_BATCH);
    for (const item of deletionBatch) {
      const kind = item?.kind;
      const id = typeof item?.id === "string" ? item.id : "";
      if (
        (kind !== "text" && kind !== "lookup" && kind !== "context") ||
        !isValidId(id)
      ) {
        continue;
      }
      const deletedAt = new Date(item?.deletedAt ?? "");
      const when = Number.isNaN(deletedAt.getTime()) ? syncedAt : deletedAt;
      const revBeforeItem = currentRev;
      try {
        await tx.transaction(async (sp) => {
          const rev = nextRev();
          if (kind === "text") {
            await sp
              .delete(texts)
              .where(and(eq(texts.userId, userId), eq(texts.id, id)));
          } else if (kind === "lookup") {
            await sp
              .delete(lookups)
              .where(and(eq(lookups.userId, userId), eq(lookups.id, id)));
          } else {
            await sp
              .delete(contexts)
              .where(and(eq(contexts.userId, userId), eq(contexts.id, id)));
          }
          await sp
            .insert(deletions)
            .values({ userId, kind, id, deletedAt: when, rev })
            .onConflictDoUpdate({
              target: [deletions.userId, deletions.kind, deletions.id],
              set: { deletedAt: when, rev },
            });
          accepted.deletions.push({ kind, id, rev });
        });
      } catch {
        currentRev = revBeforeItem;
      }
    }

    // Load tombstones relevant to this batch.
    const tombstoneIds = tombstoneIdsForPush({
      deletions: deletionBatch,
      texts: (body.texts ?? []).slice(0, SYNC_BATCH),
      lookups: (body.lookups ?? []).slice(0, SYNC_BATCH),
      contexts: (body.contexts ?? []).slice(0, SYNC_BATCH),
    });
    const tombstoneRows =
      tombstoneIds.length === 0
        ? []
        : await tx
            .select({
              kind: deletions.kind,
              id: deletions.id,
              deletedAt: deletions.deletedAt,
            })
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
    const deadContextDates = new Map(
      tombstoneRows
        .filter((row) => row.kind === "context")
        .map((row) => [row.id, row.deletedAt]),
    );

    // 2. Texts (insert, in-place update, or concurrent-edit auto-fork)
    const textBatch = (body.texts ?? []).slice(0, SYNC_BATCH);
    if (textBatch.length > 0) {
      const candidateTextIds = Array.from(
        new Set(
          textBatch
            .map((item) => item?.id)
            .filter((id): id is string => isValidId(id)),
        ),
      );
      let usedBytes = 0;
      const storedById = new Map<string, typeof texts.$inferSelect>();
      if (candidateTextIds.length > 0) {
        const [usageRow] = await tx
          .select({
            bytes: sql<number>`coalesce(sum(octet_length(${texts.title}) + octet_length(${texts.language}) + octet_length(${texts.languageLabel}) + octet_length(${texts.content})), 0)::int`,
          })
          .from(texts)
          .where(eq(texts.userId, userId));
        usedBytes = Number(usageRow?.bytes ?? 0);

        const existingTexts = await tx
          .select()
          .from(texts)
          .where(
            and(eq(texts.userId, userId), inArray(texts.id, candidateTextIds)),
          );
        for (const row of existingTexts) {
          storedById.set(row.id, row);
        }
      }

      // Loaded lazily only if a row actually hits the concurrent-edit fork path,
      // and without reading `content`.
      let forkContext: {
        takenTitles: Set<string>;
        takenTextIds: Set<string>;
      } | null = null;
      const noteTakenText = (
        id: string,
        title: string,
        languageLabel: string,
      ) => {
        if (!forkContext) return;
        forkContext.takenTextIds.add(id);
        allocateUniqueTitle(title, forkContext.takenTitles, languageLabel);
      };
      const ensureForkContext = async () => {
        if (forkContext) return forkContext;
        const metaRows = await tx
          .select({
            id: texts.id,
            title: texts.title,
            languageLabel: texts.languageLabel,
          })
          .from(texts)
          .where(eq(texts.userId, userId));
        const takenTitles = new Set<string>();
        const takenTextIds = new Set<string>();
        for (const row of metaRows) {
          allocateUniqueTitle(row.title, takenTitles, row.languageLabel);
          takenTextIds.add(row.id);
        }
        forkContext = { takenTitles, takenTextIds };
        return forkContext;
      };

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
        const updatedAtParsed = item?.updatedAt
          ? new Date(item.updatedAt)
          : syncedAt;
        const updatedAt = Number.isNaN(updatedAtParsed.getTime())
          ? syncedAt
          : updatedAtParsed;
        const baseRev = parseBaseRev(item?.baseRev);

        const stored = storedById.get(normalised.value.id);
        const isDead = deadTexts.has(normalised.value.id);
        const decision = decideTextPush(
          { ...normalised.value, baseRev },
          stored,
          isDead,
        );

        if (decision.action === "suppress") {
          suppressed.texts.push(normalised.value.id);
          continue;
        }

        if (decision.action === "noop" && stored) {
          accepted.texts.push({ id: stored.id, rev: stored.rev });
          continue;
        }

        if (decision.action === "insert") {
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
          const revBeforeItem = currentRev;
          try {
            const inserted = await tx.transaction(async (sp) => {
              const rev = nextRev();
              const [row] = await sp
                .insert(texts)
                .values({
                  id: normalised.value.id,
                  userId,
                  title: normalised.value.title,
                  language: normalised.value.language,
                  languageLabel: normalised.value.languageLabel,
                  content: normalised.value.content,
                  createdAt,
                  updatedAt,
                  syncedAt,
                  rev,
                })
                .returning();
              return row!;
            });
            storedById.set(inserted.id, inserted);
            noteTakenText(inserted.id, inserted.title, inserted.languageLabel);
            usedBytes += addBytes;
            accepted.texts.push({ id: inserted.id, rev: inserted.rev });
          } catch (error) {
            currentRev = revBeforeItem;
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
          }
          continue;
        }

        if (decision.action === "update" && stored) {
          const oldBytes = estimateTextBytes(stored);
          const newBytes = estimateTextBytes(normalised.value);
          const quota = quotaWouldExceed(usedBytes - oldBytes + newBytes);
          if (quota) {
            rejected.push({
              kind: "text",
              id: normalised.value.id,
              code: quota.code,
              message: quota.message,
            });
            continue;
          }
          const revBeforeItem = currentRev;
          try {
            const updatedRow = await tx.transaction(async (sp) => {
              const rev = nextRev();
              const [row] = await sp
                .update(texts)
                .set({
                  title: normalised.value.title,
                  language: normalised.value.language,
                  languageLabel: normalised.value.languageLabel,
                  content: normalised.value.content,
                  updatedAt,
                  syncedAt,
                  rev,
                })
                .where(
                  and(
                    eq(texts.userId, userId),
                    eq(texts.id, normalised.value.id),
                  ),
                )
                .returning();
              return row!;
            });
            storedById.set(updatedRow.id, updatedRow);
            noteTakenText(
              updatedRow.id,
              updatedRow.title,
              updatedRow.languageLabel,
            );
            usedBytes = usedBytes - oldBytes + newBytes;
            accepted.texts.push({ id: updatedRow.id, rev: updatedRow.rev });
          } catch (error) {
            currentRev = revBeforeItem;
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
          }
          continue;
        }

        // Concurrent edit or edit against a tombstoned id: preserve both by forking.
        const { takenTitles, takenTextIds } = await ensureForkContext();
        let forkedId = crypto.randomUUID();
        while (takenTextIds.has(forkedId) || deadTexts.has(forkedId)) {
          forkedId = crypto.randomUUID();
        }
        const forkedTitle = allocateUniqueTitle(
          normalised.value.title,
          takenTitles,
          normalised.value.languageLabel,
        );
        const forkedCandidate = {
          id: forkedId,
          title: forkedTitle,
          language: normalised.value.language,
          languageLabel: normalised.value.languageLabel,
          content: normalised.value.content,
        };
        const addBytes = estimateTextBytes(forkedCandidate);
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
        const revBeforeItem = currentRev;
        try {
          const forkedRow = await tx.transaction(async (sp) => {
            const rev = nextRev();
            const [row] = await sp
              .insert(texts)
              .values({
                id: forkedCandidate.id,
                userId,
                title: forkedCandidate.title,
                language: forkedCandidate.language,
                languageLabel: forkedCandidate.languageLabel,
                content: forkedCandidate.content,
                createdAt: syncedAt,
                updatedAt,
                syncedAt,
                rev,
              })
              .returning();
            return row!;
          });
          storedById.set(forkedRow.id, forkedRow);
          takenTextIds.add(forkedRow.id);
          usedBytes += addBytes;
          forked.push({
            oldId: normalised.value.id,
            canonical: stored ? asPullText(stored) : null,
            forked: asPullText(forkedRow),
          });
        } catch (error) {
          currentRev = revBeforeItem;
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
        }
      }
    }

    // 3. Lookups (insert or upgrade `not_found` -> `found` in place)
    const lookupBatch = (body.lookups ?? []).slice(0, SYNC_BATCH);
    if (lookupBatch.length > 0) {
      const candidateIds = lookupBatch
        .map((item) => item?.id)
        .filter((id): id is string => isValidId(id));
      const existingLookups =
        candidateIds.length === 0
          ? []
          : await tx
              .select()
              .from(lookups)
              .where(
                and(
                  eq(lookups.userId, userId),
                  inArray(lookups.id, candidateIds),
                ),
              );
      const lookupById = new Map(existingLookups.map((row) => [row.id, row]));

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

        if (deadLookups.has(normalised.value.id)) {
          suppressed.lookups.push(normalised.value.id);
          continue;
        }

        const chain = clampLookupChain(item?.chain);
        const storedChain = chain.length > 0 ? chain : null;
        const stored = lookupById.get(normalised.value.id);

        if (stored) {
          if (
            stored.status === "not_found" &&
            normalised.value.status === "found"
          ) {
            const revBeforeItem = currentRev;
            try {
              const updatedRow = await tx.transaction(async (sp) => {
                const rev = nextRev();
                const [row] = await sp
                  .update(lookups)
                  .set({
                    status: "found",
                    lemma: normalised.value.lemma,
                    chain: storedChain,
                    syncedAt,
                    rev,
                  })
                  .where(
                    and(
                      eq(lookups.userId, userId),
                      eq(lookups.id, normalised.value.id),
                    ),
                  )
                  .returning();
                return row!;
              });
              lookupById.set(updatedRow.id, updatedRow);
              accepted.lookups.push({
                id: updatedRow.id,
                rev: updatedRow.rev,
              });
            } catch (error) {
              currentRev = revBeforeItem;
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
            }
          } else {
            accepted.lookups.push({ id: stored.id, rev: stored.rev });
          }
          continue;
        }

        const revBeforeItem = currentRev;
        try {
          const inserted = await tx.transaction(async (sp) => {
            const rev = nextRev();
            const [row] = await sp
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
                rev,
              })
              .returning();
            return row!;
          });
          lookupById.set(inserted.id, inserted);
          accepted.lookups.push({ id: inserted.id, rev: inserted.rev });
        } catch (error) {
          currentRev = revBeforeItem;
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
        }
      }
    }

    // 4. Contexts (deterministic id from normalized triple)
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

      const canonicalId = contextId(
        normalised.value.language,
        normalised.value.lemma,
        normalised.value.sentence,
      );
      if (normalised.value.id !== canonicalId) {
        rejected.push({
          kind: "context",
          id: normalised.value.id,
          code: "invalid_context",
          message: "That context sentence has an invalid id.",
        });
        continue;
      }

      const createdAt = new Date(item?.createdAt ?? "");
      if (Number.isNaN(createdAt.getTime())) {
        rejected.push({
          kind: "context",
          id: canonicalId,
          code: "invalid_context",
          message: "That context sentence could not be saved.",
        });
        continue;
      }

      const deletedAt = deadContextDates.get(canonicalId);
      if (deletedAt && createdAt.getTime() < deletedAt.getTime()) {
        suppressed.contexts.push(canonicalId);
        continue;
      }

      const [existing] = await tx
        .select()
        .from(contexts)
        .where(
          and(eq(contexts.userId, userId), eq(contexts.id, canonicalId)),
        )
        .limit(1);

      if (existing) {
        accepted.contexts.push({ id: existing.id, rev: existing.rev });
        continue;
      }

      const revBeforeItem = currentRev;
      try {
        const inserted = await tx.transaction(async (sp) => {
          if (deletedAt) {
            await sp
              .delete(deletions)
              .where(
                and(
                  eq(deletions.userId, userId),
                  eq(deletions.kind, "context"),
                  eq(deletions.id, canonicalId),
                ),
              );
          }
          const rev = nextRev();
          const [row] = await sp
            .insert(contexts)
            .values({
              id: canonicalId,
              userId,
              language: normalised.value.language,
              lemma: normalised.value.lemma,
              sentence: normalised.value.sentence,
              createdAt,
              syncedAt,
              rev,
            })
            .returning();
          return row!;
        });
        deadContextDates.delete(canonicalId);
        accepted.contexts.push({ id: inserted.id, rev: inserted.rev });
      } catch (error) {
        currentRev = revBeforeItem;
        const failure = limitFailureFromDbError(error) ?? {
          code: "db_constraint" as const,
          message: dbConstraintMessage(),
        };
        rejected.push({
          kind: "context",
          id: canonicalId,
          code: failure.code,
          message: failure.message,
        });
      }
    }

    if (currentRev !== revBefore) {
      await tx
        .update(accountSync)
        .set({ lastRev: currentRev })
        .where(eq(accountSync.userId, userId));
    }

    return {
      accountEpoch: currentEpoch,
      preferences: prefsPayload,
      preferencesStatus,
      accepted,
      suppressed,
      forked,
      rejected,
      cursor: currentRev,
      canAdvanceCursor: clientCursor !== null && clientCursor === revBefore,
      syncedAt: syncedAt.toISOString(),
    };
  });

  return syncJson(response);
}
