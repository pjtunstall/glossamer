-- Drop offline-sync tables, revision columns, and tombstone trigger.
-- Add direct-query indexes for server-backed CRUD.
DROP TABLE IF EXISTS "deletions";--> statement-breakpoint
DROP FUNCTION IF EXISTS "deletions_enforce_user_cap"();--> statement-breakpoint
DROP TABLE IF EXISTS "account_sync";--> statement-breakpoint
DROP INDEX IF EXISTS "texts_user_rev_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "lookups_user_rev_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "contexts_user_rev_idx";--> statement-breakpoint
ALTER TABLE "texts"
  DROP COLUMN IF EXISTS "synced_at",
  DROP COLUMN IF EXISTS "rev";--> statement-breakpoint
ALTER TABLE "lookups"
  DROP COLUMN IF EXISTS "synced_at",
  DROP COLUMN IF EXISTS "rev";--> statement-breakpoint
ALTER TABLE "contexts"
  DROP COLUMN IF EXISTS "synced_at",
  DROP COLUMN IF EXISTS "rev";--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "texts_user_created_idx"
  ON "texts" USING btree ("user_id", "created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lookups_user_lang_looked_up_idx"
  ON "lookups" USING btree ("user_id", "language", "looked_up_at");
