-- Tombstone cap. Lock class 4. MAX_DELETIONS = 30000.
-- An id that already exists skips eviction. A new id at the cap drops the
-- oldest tombstone (deleted_at, then kind, then id) so the new delete is kept.
CREATE OR REPLACE FUNCTION deletions_enforce_user_cap() RETURNS trigger AS $$
DECLARE
  max_rows integer := 30000;
  n integer;
  drop_kind text;
  drop_id text;
BEGIN
  PERFORM pg_advisory_xact_lock(4, hashtext(NEW.user_id));

  IF EXISTS (
    SELECT 1 FROM deletions
    WHERE user_id = NEW.user_id AND kind = NEW.kind AND id = NEW.id
  ) THEN
    RETURN NEW;
  END IF;

  SELECT count(*)::integer INTO n FROM deletions WHERE user_id = NEW.user_id;

  WHILE n >= max_rows LOOP
    SELECT kind, id INTO drop_kind, drop_id
    FROM deletions
    WHERE user_id = NEW.user_id
    ORDER BY deleted_at ASC, kind ASC, id ASC
    LIMIT 1;

    IF drop_id IS NULL THEN
      EXIT;
    END IF;

    DELETE FROM deletions
    WHERE user_id = NEW.user_id AND kind = drop_kind AND id = drop_id;

    n := n - 1;
  END LOOP;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
DROP TRIGGER IF EXISTS deletions_enforce_user_cap_trg ON deletions;--> statement-breakpoint
CREATE TRIGGER deletions_enforce_user_cap_trg
  BEFORE INSERT ON deletions
  FOR EACH ROW
  EXECUTE PROCEDURE deletions_enforce_user_cap();
