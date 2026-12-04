-- History pages walk (user_id, language, looked_up_at DESC, id COLLATE "C" DESC).
DROP INDEX IF EXISTS "lookups_user_lang_looked_up_idx";--> statement-breakpoint
CREATE INDEX "lookups_user_lang_looked_up_idx"
  ON "lookups" USING btree ("user_id", "language", "looked_up_at" DESC, "id" COLLATE "C" DESC);
