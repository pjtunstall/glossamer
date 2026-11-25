ALTER TABLE "contexts" ADD CONSTRAINT "contexts_id_len" CHECK (char_length("contexts"."id") <= 64);--> statement-breakpoint
ALTER TABLE "contexts" ADD CONSTRAINT "contexts_language_len" CHECK (char_length("contexts"."language") <= 32);--> statement-breakpoint
ALTER TABLE "contexts" ADD CONSTRAINT "contexts_lemma_len" CHECK (char_length("contexts"."lemma") <= 500);--> statement-breakpoint
ALTER TABLE "contexts" ADD CONSTRAINT "contexts_sentence_len" CHECK (char_length("contexts"."sentence") <= 300);--> statement-breakpoint
ALTER TABLE "lookups" ADD CONSTRAINT "lookups_id_len" CHECK (char_length("lookups"."id") <= 64);--> statement-breakpoint
ALTER TABLE "lookups" ADD CONSTRAINT "lookups_language_len" CHECK (char_length("lookups"."language") <= 32);--> statement-breakpoint
ALTER TABLE "lookups" ADD CONSTRAINT "lookups_edition_len" CHECK (char_length("lookups"."edition") <= 16);--> statement-breakpoint
ALTER TABLE "lookups" ADD CONSTRAINT "lookups_surface_len" CHECK (char_length("lookups"."surface") <= 500);--> statement-breakpoint
ALTER TABLE "lookups" ADD CONSTRAINT "lookups_sentence_len" CHECK (char_length("lookups"."sentence") <= 600);--> statement-breakpoint
ALTER TABLE "lookups" ADD CONSTRAINT "lookups_lemma_len" CHECK ("lookups"."lemma" IS NULL OR char_length("lookups"."lemma") <= 500);--> statement-breakpoint
ALTER TABLE "preferences" ADD CONSTRAINT "preferences_language_len" CHECK (char_length("preferences"."language") <= 32);--> statement-breakpoint
ALTER TABLE "preferences" ADD CONSTRAINT "preferences_language_label_len" CHECK (char_length("preferences"."language_label") <= 120);--> statement-breakpoint
ALTER TABLE "texts" ADD CONSTRAINT "texts_id_len" CHECK (char_length("texts"."id") <= 64);--> statement-breakpoint
ALTER TABLE "texts" ADD CONSTRAINT "texts_title_len" CHECK (char_length("texts"."title") <= 48);--> statement-breakpoint
ALTER TABLE "texts" ADD CONSTRAINT "texts_language_len" CHECK (char_length("texts"."language") <= 32);--> statement-breakpoint
ALTER TABLE "texts" ADD CONSTRAINT "texts_language_label_len" CHECK (char_length("texts"."language_label") <= 120);--> statement-breakpoint
ALTER TABLE "texts" ADD CONSTRAINT "texts_content_len" CHECK (char_length("texts"."content") <= 20000);--> statement-breakpoint
-- Per-user texts quota (MAX_TEXTS_MB = 20). Same estimate as app code:
-- (title + language + language_label + content) char lengths * 2.
CREATE OR REPLACE FUNCTION texts_enforce_user_quota() RETURNS trigger AS $$
DECLARE
  max_bytes bigint := 20 * 1024 * 1024;
  other_bytes bigint;
  new_bytes bigint;
BEGIN
  -- Re-push of an existing id is a no-op (ON CONFLICT DO NOTHING); skip quota.
  IF EXISTS (
    SELECT 1 FROM texts WHERE user_id = NEW.user_id AND id = NEW.id
  ) THEN
    RETURN NEW;
  END IF;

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
DROP TRIGGER IF EXISTS texts_enforce_user_quota_trg ON texts;--> statement-breakpoint
CREATE TRIGGER texts_enforce_user_quota_trg
  BEFORE INSERT ON texts
  FOR EACH ROW
  EXECUTE PROCEDURE texts_enforce_user_quota();