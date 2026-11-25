CREATE TABLE "deletions" (
	"user_id" text NOT NULL,
	"kind" text NOT NULL,
	"id" text NOT NULL,
	"deleted_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "deletions_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action,
	CONSTRAINT "deletions_pkey" PRIMARY KEY("user_id","kind","id"),
	CONSTRAINT "deletions_kind" CHECK ("kind" in ('text', 'lookup', 'context')),
	CONSTRAINT "deletions_id_len" CHECK (char_length("id") <= 64)
);
