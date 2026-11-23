import { getSql } from "@/lib/server/postgres";
import {
  contexts,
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
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const db = getSql();
  await Promise.all([
    db.delete(texts).where(eq(texts.userId, userId)),
    db.delete(lookups).where(eq(lookups.userId, userId)),
    db.delete(contexts).where(eq(contexts.userId, userId)),
    db.delete(preferences).where(eq(preferences.userId, userId)),
  ]);

  return NextResponse.json({ ok: true });
}
