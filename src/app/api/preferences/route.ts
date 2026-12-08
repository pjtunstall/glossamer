import { normalizePalette } from "@/lib/palette";
import { emitLibraryChange } from "@/lib/realtime/libraryEvents";
import {
  privateJson,
  readJsonObject,
  requireAccountAuth,
  serializePreferences,
} from "@/lib/server/apiHelpers";
import { preferences } from "@/lib/server/schema";
import { withUser } from "@/lib/server/withUser";
import { legacyDate } from "@/lib/time";
import { clampLanguage, clampLanguageLabel } from "@/lib/validateLimits";
import { eq } from "drizzle-orm";

const MAX_PREFS_BODY_BYTES = 16 * 1024;

export async function GET(request: Request): Promise<Response> {
  const auth = await requireAccountAuth(request);
  if (!auth.ok) return auth.response;

  const [row] = await withUser(auth.userId, (tx) =>
    tx
      .select()
      .from(preferences)
      .where(eq(preferences.userId, auth.userId))
      .limit(1),
  );

  return privateJson({ preferences: serializePreferences(row) });
}

export async function PUT(request: Request): Promise<Response> {
  const auth = await requireAccountAuth(request);
  if (!auth.ok) return auth.response;

  const parsed = await readJsonObject(request, MAX_PREFS_BODY_BYTES);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  if (body.language !== undefined && typeof body.language !== "string") {
    return privateJson({ error: "Invalid preferences" }, 400);
  }
  if (
    body.languageLabel !== undefined &&
    typeof body.languageLabel !== "string"
  ) {
    return privateJson({ error: "Invalid preferences" }, 400);
  }
  if (
    body.highlighting !== undefined &&
    typeof body.highlighting !== "boolean"
  ) {
    return privateJson({ error: "Invalid preferences" }, 400);
  }

  const [existing] = await withUser(auth.userId, (tx) =>
    tx
      .select()
      .from(preferences)
      .where(eq(preferences.userId, auth.userId))
      .limit(1),
  );

  const language =
    body.language !== undefined
      ? clampLanguage(body.language) || "?"
      : (existing?.language ?? "?");
  const languageLabel =
    body.languageLabel !== undefined
      ? clampLanguageLabel(body.languageLabel).trim() ||
        (language === "?" ? "Any" : language)
      : (existing?.languageLabel ?? (language === "?" ? "Any" : language));
  const highlighting =
    body.highlighting !== undefined
      ? body.highlighting
      : (existing?.highlighting ?? true);
  const palette = normalizePalette(
    body.palette !== undefined ? body.palette : existing?.palette,
  );
  const now = legacyDate(Temporal.Now.instant());

  const [saved] = await withUser(auth.userId, (tx) =>
    tx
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
      .returning(),
  );

  await emitLibraryChange(auth.userId, { scope: "preferences" });
  return privateJson({ preferences: serializePreferences(saved) });
}
