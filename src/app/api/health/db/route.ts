import { getSql } from "@/lib/server/postgres";
import { sql } from "drizzle-orm";
import { NextResponse } from "next/server";

/** Smoke-test the Neon Postgres connection. */
export async function GET() {
  try {
    const db = getSql();
    const rows = await db.execute<{ ok: number }>(sql`select 1::int as ok`);
    const first = rows.rows[0];

    return NextResponse.json({
      ok: true,
      result: first?.ok ?? null,
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Database health check failed.";
    return NextResponse.json({ ok: false, error: message }, { status: 503 });
  }
}
