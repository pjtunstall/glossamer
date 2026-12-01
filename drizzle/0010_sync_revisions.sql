-- Revision-based sync: per-user epoch + contiguous `rev`, in-place text updates.
-- Pre-launch cutover clears test app rows before adding revision tracking.
TRUNCATE TABLE "texts", "lookups", "contexts", "deletions", "preferences";--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "account_sync" (
  "user_id" text PRIMARY KEY NOT NULL,
  "account_epoch" integer DEFAULT 1 NOT NULL,
  "last_rev" bigint DEFAULT 0 NOT NULL,
  CONSTRAINT "account_sync_user_id_user_id_fk"
    FOREIGN KEY ("user_id") REFERENCES "public"."user"("id")
    ON DELETE cascade ON UPDATE no action
);--> statement-breakpoint
ALTER TABLE "texts"
  ADD COLUMN IF NOT EXISTS "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  ADD COLUMN IF NOT EXISTS "rev" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "lookups"
  ADD COLUMN IF NOT EXISTS "rev" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "contexts"
  ADD COLUMN IF NOT EXISTS "rev" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "deletions"
  ADD COLUMN IF NOT EXISTS "rev" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "texts_user_rev_idx" ON "texts" USING btree ("user_id", "rev");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lookups_user_rev_idx" ON "lookups" USING btree ("user_id", "rev");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "contexts_user_rev_idx" ON "contexts" USING btree ("user_id", "rev");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "deletions_user_rev_idx" ON "deletions" USING btree ("user_id", "rev");--> statement-breakpoint
CREATE OR REPLACE FUNCTION texts_enforce_user_quota() RETURNS trigger AS $$
DECLARE
  max_bytes bigint := 20 * 1024 * 1024;
  other_bytes bigint;
  new_bytes bigint;
BEGIN
  PERFORM pg_advisory_xact_lock(1, hashtext(NEW.user_id));

  SELECT COALESCE(SUM(
    (char_length(title) + char_length(language) + char_length(language_label) + char_length(content)) * 2
  ), 0)
  INTO other_bytes
  FROM texts
  WHERE user_id = NEW.user_id AND id <> NEW.id;

  new_bytes := (
    char_length(NEW.title) + char_length(NEW.language) +
    char_length(NEW.language_label) + char_length(NEW.content)
  ) * 2;

  IF other_bytes + new_bytes > max_bytes THEN
    RAISE EXCEPTION 'TEXTS_QUOTA_EXCEEDED'
      USING ERRCODE = 'check_violation',
            HINT = 'Saved texts would exceed 20 MB. Remove a text and try again.';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
DROP TRIGGER IF EXISTS texts_enforce_user_quota_trg ON texts;--> statement-breakpoint
CREATE TRIGGER texts_enforce_user_quota_trg
  BEFORE INSERT OR UPDATE OF title, language, language_label, content ON texts
  FOR EACH ROW
  EXECUTE PROCEDURE texts_enforce_user_quota();
