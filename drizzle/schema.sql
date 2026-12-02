-- Current Postgres schema for Glossamer.
--
-- Readable snapshot of the database after the Drizzle migrations in this
-- directory. Drizzle applies those files, in journal order. It does not run
-- this file.
--
-- Based on:
--   drizzle/0000_nappy_thunderbolt.sql
--   drizzle/0001_drop_sync_enabled.sql
--   drizzle/0002_prefs_language_label.sql
--   drizzle/0003_size_limits.sql
--   drizzle/0004_deletions.sql
--   drizzle/0005_lookup_chain.sql
--   drizzle/0006_row_caps.sql
--   drizzle/0007_deletion_cap.sql
--   drizzle/0008_null_oauth_tokens.sql
--   drizzle/0009_lookup_chain_shape.sql
--   drizzle/0010_sync_revisions.sql
--   drizzle/0011_integer_revisions.sql
--   drizzle/0012_prefs_palette.sql
--   drizzle/0013_texts_quota_octet_length.sql
--   drizzle/0014_tombstone_floor_rev.sql
--
-- 0008_null_oauth_tokens.sql only sets existing account token columns to
-- null. It does not change the schema, so it has no statement here. The
-- columns stay nullable.

-- Lookup chain shape. MAX_LOOKUP_CHAIN = 12, MAX_LEMMA_CHARS = 500.
-- A null chain is an old row. Each element is a non-empty page title.
CREATE OR REPLACE FUNCTION glossamer_lookup_chain_ok(chain text[])
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT chain IS NULL OR (
    cardinality(chain) <= 12
    AND NOT EXISTS (
      SELECT 1
      FROM unnest(chain) AS elem
      WHERE elem IS NULL OR char_length(elem) < 1 OR char_length(elem) > 500
    )
  );
$$;

-- Texts quota: lock this user's check until the transaction ends, so two
-- writes cannot both read the old sum. Enforced on both INSERT and size-changing
-- UPDATE by summing all other rows (`id <> NEW.id`). Lock class 1 is texts;
-- 2 is lookups; 3 is contexts. MAX_TEXTS_MB = 20. Same UTF-8 byte sum as the
-- app: octet_length of title + language + language_label + content.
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

-- MAX_LOOKUPS = 10000.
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
$$ LANGUAGE plpgsql;

-- MAX_CONTEXTS = 10000.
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
$$ LANGUAGE plpgsql;

-- Tombstone cap. Lock class 4. MAX_DELETIONS = 30000.
-- An id that already exists skips eviction. A new id at the cap drops the
-- lowest-rev tombstone (rev, then kind, then id) so the new delete is kept,
-- and advances account_sync.tombstone_floor_rev past the evicted rev.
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

CREATE TABLE "user" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"email_verified" boolean DEFAULT false NOT NULL,
	"image" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp NOT NULL,
	CONSTRAINT "user_email_unique" UNIQUE("email")
);

CREATE TABLE "session" (
	"id" text PRIMARY KEY NOT NULL,
	"expires_at" timestamp NOT NULL,
	"token" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp NOT NULL,
	"ip_address" text,
	"user_agent" text,
	"user_id" text NOT NULL,
	CONSTRAINT "session_token_unique" UNIQUE("token"),
	CONSTRAINT "session_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action
);

CREATE INDEX "session_userId_idx" ON "session" USING btree ("user_id");

CREATE TABLE "account" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"provider_id" text NOT NULL,
	"user_id" text NOT NULL,
	"access_token" text,
	"refresh_token" text,
	"id_token" text,
	"access_token_expires_at" timestamp,
	"refresh_token_expires_at" timestamp,
	"scope" text,
	"password" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp NOT NULL,
	CONSTRAINT "account_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action
);

CREATE INDEX "account_userId_idx" ON "account" USING btree ("user_id");

CREATE TABLE "verification" (
	"id" text PRIMARY KEY NOT NULL,
	"identifier" text NOT NULL,
	"value" text NOT NULL,
	"expires_at" timestamp NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);

CREATE INDEX "verification_identifier_idx" ON "verification" USING btree ("identifier");

CREATE TABLE "account_sync" (
	"user_id" text PRIMARY KEY NOT NULL,
	"account_epoch" integer DEFAULT 1 NOT NULL,
	"last_rev" integer DEFAULT 0 NOT NULL,
	"tombstone_floor_rev" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "account_sync_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action
);

CREATE TABLE "preferences" (
	"user_id" text PRIMARY KEY NOT NULL,
	"language" text DEFAULT '?' NOT NULL,
	"language_label" text DEFAULT 'Any' NOT NULL,
	"highlighting" boolean DEFAULT true NOT NULL,
	"palette" text DEFAULT 'sand' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "preferences_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action,
	CONSTRAINT "preferences_language_len" CHECK (char_length("language") <= 32),
	CONSTRAINT "preferences_language_label_len" CHECK (char_length("language_label") <= 120),
	CONSTRAINT "preferences_palette" CHECK ("palette" in ('sand', 'ash'))
);

CREATE TABLE "texts" (
	"id" text NOT NULL,
	"user_id" text NOT NULL,
	"title" text NOT NULL,
	"language" text NOT NULL,
	"language_label" text NOT NULL,
	"content" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"synced_at" timestamp with time zone,
	"rev" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "texts_user_id_id_pk" PRIMARY KEY("user_id","id"),
	CONSTRAINT "texts_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action,
	CONSTRAINT "texts_id_len" CHECK (char_length("id") <= 64),
	CONSTRAINT "texts_title_len" CHECK (char_length("title") <= 48),
	CONSTRAINT "texts_language_len" CHECK (char_length("language") <= 32),
	CONSTRAINT "texts_language_label_len" CHECK (char_length("language_label") <= 120),
	CONSTRAINT "texts_content_len" CHECK (char_length("content") <= 20000)
);

CREATE INDEX "texts_user_rev_idx" ON "texts" USING btree ("user_id", "rev");

CREATE TRIGGER texts_enforce_user_quota_trg
  BEFORE INSERT OR UPDATE OF title, language, language_label, content ON texts
  FOR EACH ROW
  EXECUTE PROCEDURE texts_enforce_user_quota();

CREATE TABLE "lookups" (
	"id" text NOT NULL,
	"user_id" text NOT NULL,
	"language" text NOT NULL,
	"edition" text DEFAULT 'en' NOT NULL,
	"surface" text NOT NULL,
	"sentence" text DEFAULT '' NOT NULL,
	"lemma" text,
	"chain" text[],
	"status" text NOT NULL,
	"looked_up_at" timestamp with time zone DEFAULT now() NOT NULL,
	"synced_at" timestamp with time zone,
	"rev" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "lookups_user_id_id_pk" PRIMARY KEY("user_id","id"),
	CONSTRAINT "lookups_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action,
	CONSTRAINT "lookups_id_len" CHECK (char_length("id") <= 64),
	CONSTRAINT "lookups_language_len" CHECK (char_length("language") <= 32),
	CONSTRAINT "lookups_edition_len" CHECK (char_length("edition") <= 16),
	CONSTRAINT "lookups_surface_len" CHECK (char_length("surface") <= 500),
	CONSTRAINT "lookups_sentence_len" CHECK (char_length("sentence") <= 600),
	CONSTRAINT "lookups_lemma_len" CHECK ("lemma" IS NULL OR char_length("lemma") <= 500),
	CONSTRAINT "lookups_chain_shape" CHECK (glossamer_lookup_chain_ok("chain"))
);

CREATE INDEX "lookups_user_rev_idx" ON "lookups" USING btree ("user_id", "rev");

CREATE TRIGGER lookups_enforce_user_cap_trg
  BEFORE INSERT ON lookups
  FOR EACH ROW
  EXECUTE PROCEDURE lookups_enforce_user_cap();

CREATE TABLE "contexts" (
	"id" text NOT NULL,
	"user_id" text NOT NULL,
	"language" text NOT NULL,
	"lemma" text NOT NULL,
	"sentence" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"synced_at" timestamp with time zone,
	"rev" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "contexts_user_id_id_pk" PRIMARY KEY("user_id","id"),
	CONSTRAINT "contexts_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action,
	CONSTRAINT "contexts_id_len" CHECK (char_length("id") <= 64),
	CONSTRAINT "contexts_language_len" CHECK (char_length("language") <= 32),
	CONSTRAINT "contexts_lemma_len" CHECK (char_length("lemma") <= 500),
	CONSTRAINT "contexts_sentence_len" CHECK (char_length("sentence") <= 300)
);

CREATE INDEX "contexts_user_rev_idx" ON "contexts" USING btree ("user_id", "rev");

CREATE UNIQUE INDEX "contexts_user_lang_lemma_sentence" ON "contexts" USING btree ("user_id","language","lemma","sentence");

CREATE TRIGGER contexts_enforce_user_cap_trg
  BEFORE INSERT ON contexts
  FOR EACH ROW
  EXECUTE PROCEDURE contexts_enforce_user_cap();

CREATE TABLE "deletions" (
	"user_id" text NOT NULL,
	"kind" text NOT NULL,
	"id" text NOT NULL,
	"deleted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"rev" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "deletions_pkey" PRIMARY KEY("user_id","kind","id"),
	CONSTRAINT "deletions_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action,
	CONSTRAINT "deletions_kind" CHECK ("kind" in ('text', 'lookup', 'context')),
	CONSTRAINT "deletions_id_len" CHECK (char_length("id") <= 64)
);

CREATE INDEX "deletions_user_rev_idx" ON "deletions" USING btree ("user_id", "rev");

CREATE TRIGGER deletions_enforce_user_cap_trg
  BEFORE INSERT ON deletions
  FOR EACH ROW
  EXECUTE PROCEDURE deletions_enforce_user_cap();
