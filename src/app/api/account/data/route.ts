import { getSql } from "@/lib/server/postgres";
import {
  contexts,
  deletions,
  lookups,
  preferences,
  texts,
} from "@/lib/server/schema";
import { getSessionUserId } from "@/lib/server/session";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";

/** Delete synced app data for the current user (keeps the auth account). */
export async function DELETE(): Promise<Response> {
  const userId = await getSessionUserId();
  if (!userId) {
    return NextResponse.json(
      { error: "Unauthorized" },
      { status: 401, headers: { "Cache-Control": "private, no-store" } },
    );
  }

  const db = getSql();
  await db.transaction(async (tx) => {
    await tx.delete(texts).where(eq(texts.userId, userId));
    await tx.delete(lookups).where(eq(lookups.userId, userId));
    await tx.delete(contexts).where(eq(contexts.userId, userId));
    await tx.delete(preferences).where(eq(preferences.userId, userId));
    await tx.delete(deletions).where(eq(deletions.userId, userId));
  });

  return NextResponse.json(
    { ok: true },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
