import * as schema from "@/lib/server/schema";
import { parseEnv } from "@neon/env";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import config from "../../../neon";
import { withVerifyFullSsl } from "./ssl";

export type sqlTx = Parameters<Parameters<SqlDb["transaction"]>[0]>[0];

/**
 * Pooled Postgres for app traffic (Next.js / Vercel).
 * Use DATABASE_URL_UNPOOLED (direct) only for migrations and dumps.
 */
type SqlDb = ReturnType<typeof drizzle<typeof schema>>;

const globalForPg = globalThis as unknown as {
  glossamerPgPool?: Pool;
  glossamerSql?: SqlDb;
};

function getPool(): Pool {
  if (!globalForPg.glossamerPgPool) {
    const { postgres } = parseEnv(config, ["DATABASE_URL"]);
    globalForPg.glossamerPgPool = new Pool({
      connectionString: withVerifyFullSsl(postgres.databaseUrl),
    });
  }
  return globalForPg.glossamerPgPool;
}

/** Drizzle client over Neon's pooled connection string. */
export function getSql(): SqlDb {
  if (!globalForPg.glossamerSql) {
    globalForPg.glossamerSql = drizzle(getPool(), { schema });
  }
  return globalForPg.glossamerSql;
}
