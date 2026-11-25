import { auth } from "@/lib/auth";
import { getSql } from "@/lib/server/postgres";
import {
  contexts,
  deletions,
  lookups,
  preferences,
  texts,
} from "@/lib/server/schema";
import { mutationOriginAllowed } from "@/lib/server/sameOrigin";
import { sessionIsFresh } from "@/lib/server/sessionFresh";
import { eq } from "drizzle-orm";
import { headers } from "next/headers";
import { NextResponse } from "next/server";

function accountJson(body: unknown, status = 200): Response {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}

/** Delete synced app data for the current user (keeps the auth account). */
export async function DELETE(request: Request): Promise<Response> {
  if (!mutationOriginAllowed(request)) {
    return accountJson({ error: "Forbidden" }, 403);
  }

  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user?.id) {
    return accountJson({ error: "Unauthorized" }, 401);
  }
  if (!sessionIsFresh(session.session.createdAt)) {
    return accountJson({ error: "Sign in again, then retry." }, 403);
  }
  const userId = session.user.id;

  const db = getSql();
  await db.transaction(async (tx) => {
    await tx.delete(texts).where(eq(texts.userId, userId));
    await tx.delete(lookups).where(eq(lookups.userId, userId));
    await tx.delete(contexts).where(eq(contexts.userId, userId));
    await tx.delete(preferences).where(eq(preferences.userId, userId));
    await tx.delete(deletions).where(eq(deletions.userId, userId));
  });

  return accountJson({ ok: true });
}
