-- Tombstone cap with monotonic rev eviction and compaction floor.
-- Lock class 4. MAX_DELETIONS = 30000.
-- An id that already exists skips eviction. A new id at the cap drops the
-- lowest-rev tombstone (rev, then kind, then id) so the new delete is kept,
-- and records the highest evicted rev in account_sync.tombstone_floor_rev
-- so stale delta clients know to run a clean full pull from since=0.
ALTER TABLE "account_sync"
  ADD COLUMN IF NOT EXISTS "tombstone_floor_rev" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE OR REPLACE FUNCTION deletions_enforce_user_cap() RETURNS trigger AS $$
DECLARE
  max_rows integer := 30000;
  n integer;
  drop_kind text;
  drop_id text;
  drop_rev integer;
  max_dropped_rev integer := 0;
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
    SELECT kind, id, rev INTO drop_kind, drop_id, drop_rev
    FROM deletions
    WHERE user_id = NEW.user_id
    ORDER BY rev ASC, kind ASC, id ASC
    LIMIT 1;

    IF drop_id IS NULL THEN
      EXIT;
    END IF;

    DELETE FROM deletions
    WHERE user_id = NEW.user_id AND kind = drop_kind AND id = drop_id;

    IF drop_rev > max_dropped_rev THEN
      max_dropped_rev := drop_rev;
    END IF;

    n := n - 1;
  END LOOP;

  IF max_dropped_rev > 0 THEN
    INSERT INTO account_sync (user_id, account_epoch, last_rev, tombstone_floor_rev)
    VALUES (NEW.user_id, 1, 0, max_dropped_rev)
    ON CONFLICT (user_id) DO UPDATE
      SET tombstone_floor_rev = GREATEST(
        account_sync.tombstone_floor_rev,
        EXCLUDED.tombstone_floor_rev
      );
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
