ALTER TABLE "preferences" ADD COLUMN "palette" text DEFAULT 'sand' NOT NULL;--> statement-breakpoint
ALTER TABLE "preferences" ADD CONSTRAINT "preferences_palette" CHECK ("palette" in ('sand', 'ash'));
