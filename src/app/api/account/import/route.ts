import { SYNC_BATCH, SYNC_MAX_BODY_BYTES } from "@/lib/config";
import { normalizePalette } from "@/lib/palette";
import {
  parseExportPayload,
  type ImportSkip,
} from "@/lib/db/exportImport";
import { dbConstraintMessage } from "@/lib/limitMessages";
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
import type { SyncAcceptedItem, SyncPreferencesPayload } from "@/lib/sync/types";
import { eq, sql } from "drizzle-orm";
import { NextResponse } from "next/server";

export type AccountImportResponse =
  | {
      ok: true;
      accountEpoch: number;
      cursor: number;
      syncedAt: string;
      preferences: SyncPreferencesPayload | null;
      revs: {
        texts: SyncAcceptedItem[];
        lookups: SyncAcceptedItem[];
        contexts: SyncAcceptedItem[];
      };
      skipped: ImportSkip[];
    }
  | {
      ok: false;
      error: string;
    };

function importJson(body: AccountImportResponse, status = 200): Response {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}

function chunkArray<T>(items: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

/**
 * Atomically replace this user's texts, lookups, contexts, and preferences
 * with a validated export file, incrementing `account_epoch` so other devices
 * replace their synced copies on their next sync.
 */
export async function POST(request: Request): Promise<Response> {
  if (!mutationOriginAllowed(request)) {
    return importJson({ ok: false, error: "Forbidden" }, 403);
  }

  const userId = await getSessionUserId();
  if (!userId) {
    return importJson({ ok: false, error: "Unauthorized" }, 401);
  }
  if (!(await allowSyncRequest(userId))) {
    return importJson(
      { ok: false, error: "Too many requests. Try again in a moment." },
      429,
    );
  }

  let raw: unknown;
  try {
    raw = await readJsonLimited(request, SYNC_MAX_BODY_BYTES);
  } catch (error) {
    if (error instanceof RequestBodyError) {
      return importJson({ ok: false, error: error.message }, error.status);
    }
    return importJson({ ok: false, error: "Invalid JSON" }, 400);
  }

  const parsed = parseExportPayload(raw);
  if (!parsed.ok) {
    return importJson({ ok: false, error: parsed.error }, 400);
  }

  const db = getSql();
  const syncedAt = new Date();
  const {
    texts: importedTexts,
    lookups: importedLookups,
    contexts: importedContexts,
    preferences: importedPrefs,
    skipped,
  } = parsed.value;

  try {
    const result = await db.transaction(async (tx) => {
      await tx
        .insert(accountSync)
        .values({ userId, accountEpoch: 1, lastRev: 0 })
        .onConflictDoNothing();

      const locked = await tx.execute<{
        account_epoch: number;
        last_rev: number;
      }>(
        sql`SELECT account_epoch, last_rev FROM account_sync WHERE user_id = ${userId} FOR UPDATE`,
      );
      const nextEpoch = Number(locked.rows[0]?.account_epoch ?? 1) + 1;
      let currentRev = locked.rows[0]?.last_rev ?? 0;
      const nextRev = () => {
        currentRev += 1;
        return currentRev;
      };

      await tx.delete(texts).where(eq(texts.userId, userId));
      await tx.delete(lookups).where(eq(lookups.userId, userId));
      await tx.delete(contexts).where(eq(contexts.userId, userId));
      await tx.delete(deletions).where(eq(deletions.userId, userId));

      const textRevs: SyncAcceptedItem[] = [];
      for (const chunk of chunkArray(importedTexts, SYNC_BATCH)) {
        const values = chunk.map((row) => {
          const rev = nextRev();
          textRevs.push({ id: row.id, rev });
          return {
            id: row.id,
            userId,
            title: row.title,
            language: row.language,
            languageLabel: row.languageLabel,
            content: row.content,
            createdAt: new Date(row.created_at),
            updatedAt: new Date(row.updated_at ?? row.created_at),
            syncedAt,
            rev,
          };
        });
        await tx.insert(texts).values(values);
      }

      const lookupRevs: SyncAcceptedItem[] = [];
      for (const chunk of chunkArray(importedLookups, SYNC_BATCH)) {
        const values = chunk.map((row) => {
          const rev = nextRev();
          lookupRevs.push({ id: row.id, rev });
          return {
            id: row.id,
            userId,
            language: row.language,
            edition: row.edition,
            surface: row.surface,
            sentence: row.sentence,
            lemma: row.lemma,
            chain: row.chain && row.chain.length > 0 ? row.chain : null,
            status: row.status,
            lookedUpAt: new Date(row.looked_up_at),
            syncedAt,
            rev,
          };
        });
        await tx.insert(lookups).values(values);
      }

      const contextRevs: SyncAcceptedItem[] = [];
      for (const chunk of chunkArray(importedContexts, SYNC_BATCH)) {
        const values = chunk.map((row) => {
          const rev = nextRev();
          contextRevs.push({ id: row.id, rev });
          return {
            id: row.id,
            userId,
            language: row.language,
            lemma: row.lemma,
            sentence: row.sentence,
            createdAt: new Date(row.created_at),
            syncedAt,
            rev,
          };
        });
        await tx.insert(contexts).values(values);
      }

      const [existingPrefs] = await tx
        .select()
        .from(preferences)
        .where(eq(preferences.userId, userId))
        .limit(1);

      let prefsPayload: SyncPreferencesPayload | null = existingPrefs
        ? {
            language: existingPrefs.language,
            languageLabel: existingPrefs.languageLabel,
            highlighting: existingPrefs.highlighting,
            palette: normalizePalette(existingPrefs.palette),
            updatedAt: existingPrefs.updatedAt.toISOString(),
          }
        : null;

      if (importedPrefs) {
        const language =
          (importedPrefs.language ?? existingPrefs?.language ?? "?") || "?";
        const languageLabel =
          (importedPrefs.languageLabel?.trim() ||
            existingPrefs?.languageLabel ||
            (language === "?" ? "Any" : language));
        const highlighting =
          importedPrefs.highlighting ?? existingPrefs?.highlighting ?? true;
        const palette = normalizePalette(
          importedPrefs.palette ?? existingPrefs?.palette,
        );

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
      }

      await tx
        .update(accountSync)
        .set({ accountEpoch: nextEpoch, lastRev: currentRev, tombstoneFloorRev: 0 })
        .where(eq(accountSync.userId, userId));

      return {
        accountEpoch: nextEpoch,
        cursor: currentRev,
        preferences: prefsPayload,
        revs: {
          texts: textRevs,
          lookups: lookupRevs,
          contexts: contextRevs,
        },
      };
    });

    return importJson({
      ok: true,
      accountEpoch: result.accountEpoch,
      cursor: result.cursor,
      syncedAt: syncedAt.toISOString(),
      preferences: result.preferences,
      revs: result.revs,
      skipped,
    });
  } catch (error) {
    const failure = limitFailureFromDbError(error);
    return importJson(
      {
        ok: false,
        error: failure ? failure.message : dbConstraintMessage(),
      },
      400,
    );
  }
}
