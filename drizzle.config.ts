import { defineConfig } from "drizzle-kit";
import { withVerifyFullSsl } from "./src/lib/server/ssl";

/**
 * Migrations use the direct (unpooled) URL — PgBouncer breaks session
 * features that Drizzle Kit / migrate need.
 */
const rawUrl =
  process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL ?? "";

export default defineConfig({
  schema: "./src/lib/server/schema/index.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: {
    url: rawUrl ? withVerifyFullSsl(rawUrl) : "",
  },
});
