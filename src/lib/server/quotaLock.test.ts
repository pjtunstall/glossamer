import { readFileSync } from "node:fs";
import pg from "pg";
import { describe, expect, it } from "vitest";
import { MAX_TEXT_CHARS, MAX_TEXTS_MB } from "@/lib/config";

function envValue(name: string): string | null {
  if (process.env[name]) return process.env[name]!;
  try {
    const text = readFileSync(
      new URL("../../../.env.local", import.meta.url),
      "utf8",
    );
    for (const line of text.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq < 0 || trimmed.slice(0, eq) !== name) continue;
      let value = trimmed.slice(eq + 1).trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      return value || null;
    }
  } catch {
    return null;
  }
  return null;
}

const databaseUrl = envValue("DATABASE_URL_UNPOOLED");

describe.skipIf(!databaseUrl)("texts quota lock", () => {
  it("holds the per-user lock until the insert transaction ends", async () => {
    const pool = new pg.Pool({ connectionString: databaseUrl!, max: 2 });
    const a = await pool.connect();
    const b = await pool.connect();
    const userId = `quota-lock-u-${crypto.randomUUID()}`;
    const idA = `quota-lock-a-${crypto.randomUUID()}`;
    const idB = `quota-lock-b-${crypto.randomUUID()}`;
    try {
      await a.query(
        `insert into "user" (id, name, email, email_verified, created_at, updated_at)
         values ($1, 'quota-test', $2, false, now(), now())`,
        [userId, `${userId}@example.test`],
      );
      await a.query("BEGIN");
      await a.query(
        `insert into texts (id, user_id, title, language, language_label, content)
         values ($1, $2, 'Lock', 'en', 'English', 'x')`,
        [idA, userId],
      );
      await b.query("BEGIN");
      await b.query("SET LOCAL lock_timeout = '1s'");
      // 55P03 is lock_not_available: B is waiting on A's per-user advisory lock.
      await expect(
        b.query(
          `insert into texts (id, user_id, title, language, language_label, content)
           values ($1, $2, 'Lock', 'en', 'English', 'y')`,
          [idB, userId],
        ),
      ).rejects.toMatchObject({ code: "55P03" });
      await b.query("ROLLBACK");
      await a.query("ROLLBACK");

      await b.query("BEGIN");
      await b.query(
        `insert into texts (id, user_id, title, language, language_label, content)
         values ($1, $2, 'Lock', 'en', 'English', 'y')`,
        [idB, userId],
      );
      const inserted = await b.query(`select 1 from texts where id = $1`, [idB]);
      expect(inserted.rowCount).toBe(1);
      await b.query("ROLLBACK");
    } finally {
      await a.query("ROLLBACK").catch(() => undefined);
      await b.query("ROLLBACK").catch(() => undefined);
      await a
        .query(`delete from "user" where id = $1`, [userId])
        .catch(() => undefined);
      a.release();
      b.release();
      await pool.end();
    }
  }, 20_000);

  it("enforces the 20 MB UTF-8 quota on in-place UPDATE without double-counting the row itself", async () => {
    const pool = new pg.Pool({ connectionString: databaseUrl!, max: 1 });
    const client = await pool.connect();
    const userId = `quota-upd-${crypto.randomUUID()}`;
    const maxCharsPerRow = MAX_TEXT_CHARS;
    // 4-byte astral char: 80,000 UTF-8 bytes per row, so ~262 rows fill 20 MiB.
    const chunk = "🙂".repeat(maxCharsPerRow);
    const rowBytes = maxCharsPerRow * 4 + 5 + 2 + 7; // 'Title' + 'en' + 'English'
    const fullCount = Math.floor((MAX_TEXTS_MB * 1024 * 1024) / rowBytes);
    try {
      await client.query("BEGIN");
      await client.query(
        `insert into "user" (id, name, email, email_verified, created_at, updated_at)
         values ($1, 'quota-upd', $2, false, now(), now())`,
        [userId, `${userId}@example.test`],
      );
      await client.query(
        "alter table texts disable trigger texts_enforce_user_quota_trg",
      );
      await client.query(
        `insert into texts (id, user_id, title, language, language_label, content)
         select 't' || g, $1, 'Title', 'en', 'English', $2
         from generate_series(1, $3) as g`,
        [userId, chunk, fullCount],
      );
      await client.query(
        "alter table texts enable trigger texts_enforce_user_quota_trg",
      );

      // Updating an existing full row to the same length succeeds (no double-counting).
      await client.query(
        `update texts set content = $1 where user_id = $2 and id = 't1'`,
        [chunk, userId],
      );

      // Add a small row near the remaining headroom, then grow it past 20 MB via UPDATE.
      const sumRes = await client.query<{ bytes: string }>(
        `select coalesce(sum(octet_length(title) + octet_length(language) + octet_length(language_label) + octet_length(content)), 0)::text as bytes
         from texts where user_id = $1`,
        [userId],
      );
      const used = Number(sumRes.rows[0]!.bytes);
      const remainingBytes = MAX_TEXTS_MB * 1024 * 1024 - used;
      // 4-byte chars needed to exceed remainingBytes after 'T'+'en'+'en' (5 bytes).
      const overChars = Math.floor((remainingBytes - 5) / 4) + 2;
      expect(overChars).toBeLessThanOrEqual(MAX_TEXT_CHARS);

      await client.query(
        `insert into texts (id, user_id, title, language, language_label, content)
         values ('edge', $1, 'T', 'en', 'en', 'a')`,
        [userId],
      );

      await client.query("SAVEPOINT before_overgrow");
      let failedCode = "";
      try {
        await client.query(
          `update texts set content = $1 where user_id = $2 and id = 'edge'`,
          ["🙂".repeat(overChars), userId],
        );
      } catch (error) {
        failedCode = String((error as { message?: string }).message ?? "");
      }
      await client.query("ROLLBACK TO SAVEPOINT before_overgrow");
      expect(failedCode).toContain("TEXTS_QUOTA_EXCEEDED");
    } finally {
      await client.query("ROLLBACK").catch(() => undefined);
      client.release();
      await pool.end();
    }
  }, 60_000);
});
