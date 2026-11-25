import { readFileSync } from "node:fs";
import pg from "pg";
import { describe, expect, it } from "vitest";

function envValue(name: string): string | null {
  if (process.env[name]) return process.env[name]!;
  try {
    const text = readFileSync(new URL("../../../.env.local", import.meta.url), "utf8");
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

describe.skipIf(!databaseUrl)("deletion cap", () => {
  it("keeps the newest tombstone, drops the oldest, and leaves another user alone", async () => {
    const pool = new pg.Pool({ connectionString: databaseUrl!, max: 1 });
    const client = await pool.connect();
    const userA = `cap-a-${crypto.randomUUID()}`;
    const userB = `cap-b-${crypto.randomUUID()}`;
    try {
      await client.query("BEGIN");
      await client.query(
        `insert into "user" (id, name, email, email_verified, created_at, updated_at)
         values ($1, 'cap-test', $2, false, now(), now()),
                ($3, 'cap-test', $4, false, now(), now())`,
        [userA, `${userA}@example.test`, userB, `${userB}@example.test`],
      );
      await client.query(
        `insert into deletions (user_id, kind, id, deleted_at)
         values ($1, 'text', 'keep', timestamp '2019-01-01')`,
        [userB],
      );
      await client.query(
        "alter table deletions disable trigger deletions_enforce_user_cap_trg",
      );
      await client.query(
        `insert into deletions (user_id, kind, id, deleted_at)
         select $1, 'text', 't' || g, timestamp '2020-01-01' + (g * interval '1 second')
         from generate_series(1, 30000) as g`,
        [userA],
      );
      await client.query(
        "alter table deletions enable trigger deletions_enforce_user_cap_trg",
      );
      await client.query(
        `insert into deletions (user_id, kind, id, deleted_at)
         values ($1, 'text', 'newest', now())`,
        [userA],
      );

      const count = await client.query<{ n: string }>(
        `select count(*)::text as n from deletions where user_id = $1`,
        [userA],
      );
      expect(count.rows[0]?.n).toBe("30000");

      const oldest = await client.query(
        `select 1 from deletions where user_id = $1 and id = 't1'`,
        [userA],
      );
      expect(oldest.rowCount).toBe(0);

      const newest = await client.query(
        `select 1 from deletions where user_id = $1 and id = 'newest'`,
        [userA],
      );
      expect(newest.rowCount).toBe(1);

      const other = await client.query(
        `select 1 from deletions where user_id = $1 and id = 'keep'`,
        [userB],
      );
      expect(other.rowCount).toBe(1);

      await client.query("SAVEPOINT before_dup");
      try {
        await client.query(
          `insert into deletions (user_id, kind, id, deleted_at)
           values ($1, 'text', 't2', now())`,
          [userA],
        );
        throw new Error("expected a unique violation");
      } catch (error) {
        expect(error).toMatchObject({ code: "23505" });
      }
      await client.query("ROLLBACK TO SAVEPOINT before_dup");

      const still = await client.query(
        `select 1 from deletions where user_id = $1 and id = 't2'`,
        [userA],
      );
      expect(still.rowCount).toBe(1);
      const after = await client.query<{ n: string }>(
        `select count(*)::text as n from deletions where user_id = $1`,
        [userA],
      );
      expect(after.rows[0]?.n).toBe("30000");
    } finally {
      await client.query("ROLLBACK").catch(() => undefined);
      client.release();
      await pool.end();
    }
  }, 120_000);
});
