-- Measure the per-user 20 MiB texts quota in exact UTF-8 bytes via octet_length()
-- instead of char_length() * 2. Matches client utf8ByteLength() and avoids
-- TOAST decompression / UTF-8 scanning in Postgres.
CREATE OR REPLACE FUNCTION texts_enforce_user_quota() RETURNS trigger AS $$
DECLARE
  max_bytes integer := 20 * 1024 * 1024;
  other_bytes integer;
  new_bytes integer;
BEGIN
  PERFORM pg_advisory_xact_lock(1, hashtext(NEW.user_id));

  SELECT COALESCE(SUM(
    octet_length(title) + octet_length(language) + octet_length(language_label) + octet_length(content)
  ), 0)::integer
  INTO other_bytes
  FROM texts
  WHERE user_id = NEW.user_id AND id <> NEW.id;

  new_bytes :=
    octet_length(NEW.title) + octet_length(NEW.language) +
    octet_length(NEW.language_label) + octet_length(NEW.content);

  IF other_bytes + new_bytes > max_bytes THEN
    RAISE EXCEPTION 'TEXTS_QUOTA_EXCEEDED'
      USING ERRCODE = 'check_violation',
            HINT = 'Saved texts would exceed 20 MB. Remove a text and try again.';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
