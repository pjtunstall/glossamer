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
  it("evicts by lowest rev (ignoring clock skew), advances tombstone_floor_rev, and leaves another user alone", async () => {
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
        `insert into account_sync (user_id, account_epoch, last_rev, tombstone_floor_rev)
         values ($1, 1, 30000, 0)`,
        [userA],
      );
      await client.query(
        `insert into deletions (user_id, kind, id, deleted_at, rev)
         values ($1, 'text', 'keep', timestamp '2019-01-01', 1)`,
        [userB],
      );
      await client.query(
        "alter table deletions disable trigger deletions_enforce_user_cap_trg",
      );
      // Give g = 2 an older deleted_at than g = 1 to verify rev ASC order.
      await client.query(
        `insert into deletions (user_id, kind, id, deleted_at, rev)
         select $1, 'text', 't' || g,
                case when g = 2 then timestamp '2019-06-01'
                     else timestamp '2020-01-01' + (g * interval '1 second') end,
                g
         from generate_series(1, 30000) as g`,
        [userA],
      );
      await client.query(
        "alter table deletions enable trigger deletions_enforce_user_cap_trg",
      );
      // Insert with an ancient client-clock deleted_at but high rev.
      await client.query(
        `insert into deletions (user_id, kind, id, deleted_at, rev)
         values ($1, 'text', 'newest', timestamp '2018-01-01', 30001)`,
        [userA],
      );

      const count = await client.query<{ n: string }>(
        `select count(*)::text as n from deletions where user_id = $1`,
        [userA],
      );
      expect(count.rows[0]?.n).toBe("30000");

      const evictedRev1 = await client.query(
        `select 1 from deletions where user_id = $1 and id = 't1'`,
        [userA],
      );
      expect(evictedRev1.rowCount).toBe(0);

      const keptRev2 = await client.query(
        `select 1 from deletions where user_id = $1 and id = 't2'`,
        [userA],
      );
      expect(keptRev2.rowCount).toBe(1);

      const newest = await client.query(
        `select 1 from deletions where user_id = $1 and id = 'newest'`,
        [userA],
      );
      expect(newest.rowCount).toBe(1);

      const floor1 = await client.query<{ floor: number }>(
        `select tombstone_floor_rev as floor from account_sync where user_id = $1`,
        [userA],
      );
      expect(floor1.rows[0]?.floor).toBe(1);

      const other = await client.query(
        `select 1 from deletions where user_id = $1 and id = 'keep'`,
        [userB],
      );
      expect(other.rowCount).toBe(1);

      // Next eviction drops rev 2 and advances tombstone_floor_rev to 2.
      await client.query(
        `insert into deletions (user_id, kind, id, deleted_at, rev)
         values ($1, 'text', 'newest-2', now(), 30002)`,
        [userA],
      );
      const evictedRev2 = await client.query(
        `select 1 from deletions where user_id = $1 and id = 't2'`,
        [userA],
      );
      expect(evictedRev2.rowCount).toBe(0);

      const floor2 = await client.query<{ floor: number }>(
        `select tombstone_floor_rev as floor from account_sync where user_id = $1`,
        [userA],
      );
      expect(floor2.rows[0]?.floor).toBe(2);

      // Duplicate id skips eviction and leaves tombstone_floor_rev unchanged.
      await client.query("SAVEPOINT before_dup");
      try {
        await client.query(
          `insert into deletions (user_id, kind, id, deleted_at, rev)
           values ($1, 'text', 't3', now(), 30003)`,
          [userA],
        );
        throw new Error("expected a unique violation");
      } catch (error) {
        expect(error).toMatchObject({ code: "23505" });
      }
      await client.query("ROLLBACK TO SAVEPOINT before_dup");

      const still = await client.query(
        `select 1 from deletions where user_id = $1 and id = 't3'`,
        [userA],
      );
      expect(still.rowCount).toBe(1);
      const floorAfterDup = await client.query<{ floor: number }>(
        `select tombstone_floor_rev as floor from account_sync where user_id = $1`,
        [userA],
      );
      expect(floorAfterDup.rows[0]?.floor).toBe(2);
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
