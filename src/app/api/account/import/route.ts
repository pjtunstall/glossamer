import { ACCOUNT_MAX_BODY_BYTES, WRITE_BATCH } from "@/lib/config";
import { legacyDate, legacyDateFromEpochMilliseconds } from "@/lib/time";
import { emitLibraryChange } from "@/lib/realtime/libraryEvents";
import { parseExportPayload, type ImportSkip } from "@/lib/db/exportImport";
import { dbConstraintMessage } from "@/lib/limitMessages";
import { normalizePalette } from "@/lib/palette";
import {
  chunkArray,
  privateJson,
  requireAccountAuth,
  serializePreferences,
  type ApiPreferences,
} from "@/lib/server/apiHelpers";
import { limitFailureFromDbError } from "@/lib/server/dbErrors";
import { withUser } from "@/lib/server/withUser";
import { readJsonLimited, RequestBodyError } from "@/lib/server/readJson";
import { contexts, lookups, preferences, texts } from "@/lib/server/schema";
import { eq, sql } from "drizzle-orm";

export type AccountImportResponse =
  | {
      ok: true;
      counts: { texts: number; lookups: number; contexts: number };
      preferences: ApiPreferences | null;
      skipped: ImportSkip[];
    }
  | {
      ok: false;
      error: string;
    };

/**
 * Atomically replace this user's texts, lookups, and contexts
 * with a validated version-1 export file. Preferences are updated when the
 * file includes them. Requires a recent session.
 */
export async function POST(request: Request): Promise<Response> {
  const auth = await requireAccountAuth(request, { recent: true });
  if (!auth.ok) return auth.response;

  let raw: unknown;
  try {
    raw = await readJsonLimited(request, ACCOUNT_MAX_BODY_BYTES);
  } catch (error) {
    if (error instanceof RequestBodyError) {
      return privateJson({ ok: false, error: error.message }, error.status);
    }
    return privateJson({ ok: false, error: "Invalid JSON" }, 400);
  }

  const parsed = parseExportPayload(raw);
  if (!parsed.ok) {
    return privateJson({ ok: false, error: parsed.error }, 400);
  }

  const now = legacyDate(Temporal.Now.instant());
  const {
    texts: importedTexts,
    lookups: importedLookups,
    contexts: importedContexts,
    preferences: importedPrefs,
    skipped,
  } = parsed.value;

  try {
    const result = await withUser(auth.userId, async (tx) => {
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(1, hashtext(${auth.userId}))`,
      );
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(2, hashtext(${auth.userId}))`,
      );
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(3, hashtext(${auth.userId}))`,
      );

      await tx.delete(texts).where(eq(texts.userId, auth.userId));
      await tx.delete(lookups).where(eq(lookups.userId, auth.userId));
      await tx.delete(contexts).where(eq(contexts.userId, auth.userId));

      for (const chunk of chunkArray(importedTexts, WRITE_BATCH)) {
        await tx.insert(texts).values(
          chunk.map((row) => ({
            id: row.id,
            userId: auth.userId,
            title: row.title,
            language: row.language,
            languageLabel: row.languageLabel,
            content: row.content,
            createdAt: legacyDateFromEpochMilliseconds(row.created_at),
            updatedAt: legacyDateFromEpochMilliseconds(
              row.updated_at ?? row.created_at,
            ),
          })),
        );
      }

      for (const chunk of chunkArray(importedLookups, WRITE_BATCH)) {
        await tx.insert(lookups).values(
          chunk.map((row) => ({
            id: row.id,
            userId: auth.userId,
            language: row.language,
            edition: row.edition,
            surface: row.surface,
            sentence: row.sentence,
            lemma: row.lemma,
            chain: row.chain && row.chain.length > 0 ? row.chain : null,
            status: row.status,
            lookedUpAt: legacyDateFromEpochMilliseconds(row.looked_up_at),
          })),
        );
      }

      for (const chunk of chunkArray(importedContexts, WRITE_BATCH)) {
        await tx
          .insert(contexts)
          .values(
            chunk.map((row) => ({
              id: row.id,
              userId: auth.userId,
              language: row.language,
              lemma: row.lemma,
              sentence: row.sentence,
              createdAt: legacyDateFromEpochMilliseconds(row.created_at),
            })),
          )
          .onConflictDoNothing();
      }

      const [existingPrefs] = await tx
        .select()
        .from(preferences)
        .where(eq(preferences.userId, auth.userId))
        .limit(1);

      let prefsPayload: ApiPreferences | null = serializePreferences(
        existingPrefs,
      );

      if (importedPrefs) {
        const language =
          (importedPrefs.language ?? existingPrefs?.language ?? "?") || "?";
        const languageLabel =
          importedPrefs.languageLabel?.trim() ||
          existingPrefs?.languageLabel ||
          (language === "?" ? "Any" : language);
        const highlighting =
          importedPrefs.highlighting ?? existingPrefs?.highlighting ?? true;
        const palette = normalizePalette(
          importedPrefs.palette ?? existingPrefs?.palette,
        );

        const [savedPrefs] = await tx
          .insert(preferences)
          .values({
            userId: auth.userId,
            language,
            languageLabel,
            highlighting,
            palette,
            updatedAt: now,
          })
          .onConflictDoUpdate({
            target: preferences.userId,
            set: {
              language,
              languageLabel,
              highlighting,
              palette,
              updatedAt: now,
            },
          })
          .returning();

        prefsPayload = serializePreferences(savedPrefs);
      }

      return { preferences: prefsPayload };
    });

    await emitLibraryChange(auth.userId, { scope: "library" });
    return privateJson({
      ok: true,
      counts: {
        texts: importedTexts.length,
        lookups: importedLookups.length,
        contexts: importedContexts.length,
      },
      preferences: result.preferences,
      skipped,
    } satisfies AccountImportResponse);
  } catch (error) {
    const failure = limitFailureFromDbError(error);
    return privateJson(
      {
        ok: false,
        error: failure ? failure.message : dbConstraintMessage(),
      } satisfies AccountImportResponse,
      400,
    );
  }
}
