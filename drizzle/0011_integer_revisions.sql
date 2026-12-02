-- Revision counters and the texts-quota totals are integer.
-- Per-user revisions and the 20 MiB quota fit in int4. SUM() returns bigint,
-- so the quota total is cast, matching count(*)::integer in the row-cap triggers.
ALTER TABLE "account_sync" ALTER COLUMN "last_rev" TYPE integer;--> statement-breakpoint
ALTER TABLE "texts" ALTER COLUMN "rev" TYPE integer;--> statement-breakpoint
ALTER TABLE "lookups" ALTER COLUMN "rev" TYPE integer;--> statement-breakpoint
ALTER TABLE "contexts" ALTER COLUMN "rev" TYPE integer;--> statement-breakpoint
ALTER TABLE "deletions" ALTER COLUMN "rev" TYPE integer;--> statement-breakpoint
CREATE OR REPLACE FUNCTION texts_enforce_user_quota() RETURNS trigger AS $$
DECLARE
  max_bytes integer := 20 * 1024 * 1024;
  other_bytes integer;
  new_bytes integer;
BEGIN
  PERFORM pg_advisory_xact_lock(1, hashtext(NEW.user_id));

  SELECT COALESCE(SUM(
    (char_length(title) + char_length(language) + char_length(language_label) + char_length(content)) * 2
  ), 0)::integer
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
$$ LANGUAGE plpgsql;
