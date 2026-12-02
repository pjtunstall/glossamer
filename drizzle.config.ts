import { readFileSync } from "node:fs";
import { defineConfig } from "drizzle-kit";
import { withVerifyFullSsl } from "./src/lib/server/ssl";

/**
 * Read a single key from `.env.local` as a plain KEY=VALUE fallback when no
 * database URL is set in the shell environment. Never executes shell syntax
 * and never loads unrelated secrets into `process.env`.
 */
function readEnvLocal(keys: readonly string[]): string {
  let text: string;
  try {
    text = readFileSync(new URL("./.env.local", import.meta.url), "utf8");
  } catch {
    return "";
  }
  const found = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq < 0) continue;
    const key = trimmed.slice(0, eq).trim();
    if (!keys.includes(key)) continue;
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (value) found.set(key, value);
  }
  for (const key of keys) {
    const value = found.get(key);
    if (value) return value;
  }
  return "";
}

/**
 * Migrations use the direct (unpooled) URL — PgBouncer breaks session
 * features that Drizzle Kit / migrate need.
 */
const rawUrl =
  process.env.DATABASE_URL_UNPOOLED ||
  process.env.DATABASE_URL ||
  readEnvLocal(["DATABASE_URL_UNPOOLED", "DATABASE_URL"]);

export default defineConfig({
  schema: "./src/lib/server/schema/index.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: {
    url: rawUrl ? withVerifyFullSsl(rawUrl) : "",
  },
});
