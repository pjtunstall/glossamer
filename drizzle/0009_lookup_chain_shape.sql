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
$$;--> statement-breakpoint
ALTER TABLE "lookups" DROP CONSTRAINT IF EXISTS "lookups_chain_shape";--> statement-breakpoint
ALTER TABLE "lookups" ADD CONSTRAINT "lookups_chain_shape"
  CHECK (glossamer_lookup_chain_ok("chain"));
