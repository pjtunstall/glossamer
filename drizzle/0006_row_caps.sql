-- Texts quota: lock this user's check until the transaction ends, so two
-- inserts cannot both read the old sum. An id that already exists still
-- skips the check. Lock class 1 is texts; 2 is lookups; 3 is contexts.
-- MAX_TEXTS_MB = 20, MAX_LOOKUPS = 10000, MAX_CONTEXTS = 10000.
CREATE OR REPLACE FUNCTION texts_enforce_user_quota() RETURNS trigger AS $$
DECLARE
  max_bytes bigint := 20 * 1024 * 1024;
  other_bytes bigint;
  new_bytes bigint;
BEGIN
  IF EXISTS (
    SELECT 1 FROM texts WHERE user_id = NEW.user_id AND id = NEW.id
  ) THEN
    RETURN NEW;
  END IF;

  PERFORM pg_advisory_xact_lock(1, hashtext(NEW.user_id));

  SELECT COALESCE(SUM(
    (char_length(title) + char_length(language) + char_length(language_label) + char_length(content)) * 2
  ), 0)
  INTO other_bytes
  FROM texts
  WHERE user_id = NEW.user_id;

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
CREATE OR REPLACE FUNCTION lookups_enforce_user_cap() RETURNS trigger AS $$
DECLARE
  max_rows integer := 10000;
  n integer;
BEGIN
  IF EXISTS (
    SELECT 1 FROM lookups WHERE user_id = NEW.user_id AND id = NEW.id
  ) THEN
    RETURN NEW;
  END IF;

  PERFORM pg_advisory_xact_lock(2, hashtext(NEW.user_id));

  SELECT count(*)::integer INTO n FROM lookups WHERE user_id = NEW.user_id;
  IF n >= max_rows THEN
    RAISE EXCEPTION 'LOOKUPS_CAP_EXCEEDED'
      USING ERRCODE = 'check_violation',
            HINT = 'Lookup history is full.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
DROP TRIGGER IF EXISTS lookups_enforce_user_cap_trg ON lookups;--> statement-breakpoint
CREATE TRIGGER lookups_enforce_user_cap_trg
  BEFORE INSERT ON lookups
  FOR EACH ROW
  EXECUTE PROCEDURE lookups_enforce_user_cap();--> statement-breakpoint
CREATE OR REPLACE FUNCTION contexts_enforce_user_cap() RETURNS trigger AS $$
DECLARE
  max_rows integer := 10000;
  n integer;
BEGIN
  IF EXISTS (
    SELECT 1 FROM contexts WHERE user_id = NEW.user_id AND id = NEW.id
  ) THEN
    RETURN NEW;
  END IF;

  PERFORM pg_advisory_xact_lock(3, hashtext(NEW.user_id));

  SELECT count(*)::integer INTO n FROM contexts WHERE user_id = NEW.user_id;
  IF n >= max_rows THEN
    RAISE EXCEPTION 'CONTEXTS_CAP_EXCEEDED'
      USING ERRCODE = 'check_violation',
            HINT = 'Context sentences are full.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
DROP TRIGGER IF EXISTS contexts_enforce_user_cap_trg ON contexts;--> statement-breakpoint
CREATE TRIGGER contexts_enforce_user_cap_trg
  BEFORE INSERT ON contexts
  FOR EACH ROW
  EXECUTE PROCEDURE contexts_enforce_user_cap();
