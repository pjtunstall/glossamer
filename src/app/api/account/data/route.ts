import { auth } from "@/lib/auth";
import { getSql } from "@/lib/server/postgres";
import {
  accountSync,
  contexts,
  deletions,
  lookups,
  preferences,
  texts,
} from "@/lib/server/schema";
import { mutationOriginAllowed } from "@/lib/server/sameOrigin";
import { sessionIsFresh } from "@/lib/sessionFresh";
import { eq, sql } from "drizzle-orm";
import { headers } from "next/headers";
import { NextResponse } from "next/server";

function accountJson(body: unknown, status = 200): Response {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}

/**
 * Delete synced app data for the current user (keeps the auth account).
 * Increments `account_epoch` so other devices remove their synced copies on
 * their next sync.
 */
export async function DELETE(request: Request): Promise<Response> {
  if (!mutationOriginAllowed(request)) {
    return accountJson({ error: "Forbidden" }, 403);
  }

  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user?.id) {
    return accountJson({ error: "Unauthorized" }, 401);
  }
  if (!sessionIsFresh(session.session.createdAt)) {
    return accountJson({ error: "Confirm with your sign-in provider, then retry." }, 403);
  }
  const userId = session.user.id;

  const db = getSql();
  const state = await db.transaction(async (tx) => {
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
    const lastRev = locked.rows[0]?.last_rev ?? 0;

    await tx.delete(texts).where(eq(texts.userId, userId));
    await tx.delete(lookups).where(eq(lookups.userId, userId));
    await tx.delete(contexts).where(eq(contexts.userId, userId));
    await tx.delete(preferences).where(eq(preferences.userId, userId));
    await tx.delete(deletions).where(eq(deletions.userId, userId));

    await tx
      .update(accountSync)
      .set({ accountEpoch: nextEpoch, lastRev, tombstoneFloorRev: 0 })
      .where(eq(accountSync.userId, userId));

    return { accountEpoch: nextEpoch, cursor: lastRev };
  });

  return accountJson({
    ok: true,
    accountEpoch: state.accountEpoch,
    cursor: state.cursor,
  });
}
