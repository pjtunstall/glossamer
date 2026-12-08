import { auth, type Session } from "@/lib/auth";
import { normalizePalette, type PaletteId } from "@/lib/palette";
import { allowAccountRequest } from "@/lib/server/inboundLimit";
import { readJsonLimited, RequestBodyError } from "@/lib/server/readJson";
import { mutationOriginAllowed } from "@/lib/server/sameOrigin";
import type { contexts, lookups, preferences, texts } from "@/lib/server/schema";
import { sessionIsRecent } from "@/lib/sessionRecent";
import type { EpochInput } from "@/lib/time";
import { NextResponse } from "next/server";

export type ApiText = {
  id: string;
  title: string;
  language: string;
  languageLabel: string;
  content: string;
  created_at: number;
  updated_at: number;
};

export type ApiLookup = {
  id: string;
  language: string;
  edition: string;
  surface: string;
  sentence: string;
  lemma: string | null;
  status: "found" | "not_found";
  looked_up_at: number;
  chain?: string[];
};

export type ApiContext = {
  id: string;
  language: string;
  lemma: string;
  sentence: string;
  created_at: number;
};

export type ApiPreferences = {
  language: string;
  languageLabel: string;
  highlighting: boolean;
  palette: PaletteId;
};

export function privateJson(body: unknown, status = 200): Response {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}

const MUTATING = new Set(["POST", "PATCH", "PUT", "DELETE"]);

/**
 * Account session for this request.
 * A mutating method with a missing or foreign Origin is 403.
 * A cookie that does not name a user is 401.
 */
export async function readAccountSession(
  request: Request,
): Promise<
  { ok: true; session: Session } | { ok: false; response: Response }
> {
  if (MUTATING.has(request.method) && !mutationOriginAllowed(request)) {
    return { ok: false, response: privateJson({ error: "Forbidden" }, 403) };
  }
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session?.user?.id) {
    return { ok: false, response: privateJson({ error: "Unauthorized" }, 401) };
  }
  return { ok: true, session };
}

/**
 * 403 when the session is older than `SESSION_RECENT_AGE_SECONDS`.
 * A recent session returns null so the caller can continue.
 */
export function recentSessionRefusal(
  createdAt: EpochInput,
): Response | null {
  if (sessionIsRecent(createdAt)) return null;
  return privateJson(
    { error: "Confirm with your sign-in provider, then retry." },
    403,
  );
}

/**
 * Session, then one account rate-limit token.
 * `recent` refuses an old session before that token is taken.
 */
export async function requireAccountAuth(
  request: Request,
  options?: { recent?: boolean },
): Promise<{ ok: true; userId: string } | { ok: false; response: Response }> {
  const account = await readAccountSession(request);
  if (!account.ok) return account;
  if (options?.recent) {
    const stale = recentSessionRefusal(account.session.session.createdAt);
    if (stale) return { ok: false, response: stale };
  }
  const userId = account.session.user.id;
  const decision = await allowAccountRequest(userId);
  if (decision === "unavailable") {
    return {
      ok: false,
      response: privateJson(
        { error: "Glossamer is temporarily unavailable. Please try again." },
        503,
      ),
    };
  }
  if (decision !== "allow") {
    return {
      ok: false,
      response: privateJson(
        { error: "Too many requests. Try again in a moment." },
        429,
      ),
    };
  }
  return { ok: true, userId };
}

export async function readJsonObject(
  request: Request,
  maxBytes: number,
): Promise<
  | { ok: true; data: Record<string, unknown> }
  | { ok: false; response: Response }
> {
  try {
    const parsed = await readJsonLimited(request, maxBytes);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ok: false, response: privateJson({ error: "Invalid JSON" }, 400) };
    }
    return { ok: true, data: parsed as Record<string, unknown> };
  } catch (error) {
    if (error instanceof RequestBodyError) {
      return {
        ok: false,
        response: privateJson({ error: error.message }, error.status),
      };
    }
    return { ok: false, response: privateJson({ error: "Invalid JSON" }, 400) };
  }
}

export function serializePreferences(
  row: typeof preferences.$inferSelect | undefined,
): ApiPreferences | null {
  if (!row) return null;
  return {
    language: row.language,
    languageLabel: row.languageLabel,
    highlighting: row.highlighting,
    palette: normalizePalette(row.palette),
  };
}

export function serializeText(row: typeof texts.$inferSelect): ApiText {
  return {
    id: row.id,
    title: row.title,
    language: row.language,
    languageLabel: row.languageLabel,
    content: row.content,
    created_at: row.createdAt.toTemporalInstant().epochMilliseconds,
    updated_at: row.updatedAt.toTemporalInstant().epochMilliseconds,
  };
}

export function serializeLookup(row: typeof lookups.$inferSelect): ApiLookup {
  return {
    id: row.id,
    language: row.language,
    edition: row.edition,
    surface: row.surface,
    sentence: row.sentence,
    lemma: row.lemma,
    status: row.status === "not_found" ? "not_found" : "found",
    looked_up_at: row.lookedUpAt.toTemporalInstant().epochMilliseconds,
    ...(row.chain && row.chain.length > 0 ? { chain: row.chain } : {}),
  };
}

export function serializeContext(row: typeof contexts.$inferSelect): ApiContext {
  return {
    id: row.id,
    language: row.language,
    lemma: row.lemma,
    sentence: row.sentence,
    created_at: row.createdAt.toTemporalInstant().epochMilliseconds,
  };
}

export function chunkArray<T>(items: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}
