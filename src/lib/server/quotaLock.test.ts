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

describe.skipIf(!databaseUrl)("texts quota lock", () => {
  it("holds the per-user lock until the insert transaction ends", async () => {
    const pool = new pg.Pool({ connectionString: databaseUrl!, max: 2 });
    const a = await pool.connect();
    const b = await pool.connect();
    const idA = `quota-lock-a-${crypto.randomUUID()}`;
    const idB = `quota-lock-b-${crypto.randomUUID()}`;
    try {
      const user = await a.query<{ id: string }>(`select id from "user" limit 1`);
      expect(user.rows[0]?.id).toBeTruthy();
      const userId = user.rows[0]!.id;
      await a.query("BEGIN");
      await a.query(
        `insert into texts (id, user_id, title, language, language_label, content)
         values ($1, $2, 'Lock', 'en', 'English', 'x')`,
        [idA, userId],
      );
      await b.query("BEGIN");
      let finished = false;
      const pending = b
        .query(
          `insert into texts (id, user_id, title, language, language_label, content)
           values ($1, $2, 'Lock', 'en', 'English', 'y')`,
          [idB, userId],
        )
        .then(
          () => {
            finished = true;
          },
          () => {
            finished = true;
          },
        );
      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(finished).toBe(false);
      await a.query("ROLLBACK");
      await pending;
      expect(finished).toBe(true);
      await b.query("ROLLBACK");
    } finally {
      await a.query("ROLLBACK").catch(() => undefined);
      await b.query("ROLLBACK").catch(() => undefined);
      a.release();
      b.release();
      await pool.end();
    }
  }, 20_000);
});
