-- An asset's extra description: a free text, five described values, and its photos.
-- And what its depreciation counts: the days (the way it was), or the months, each month alike.
ALTER TABLE "fixed_assets" ADD COLUMN IF NOT EXISTS "extra_text" varchar(2000) NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE "fixed_assets" ADD COLUMN IF NOT EXISTS "extra_values" jsonb NOT NULL DEFAULT '[]'::jsonb;
--> statement-breakpoint
ALTER TABLE "fixed_assets" ADD COLUMN IF NOT EXISTS "basis" varchar(5) NOT NULL DEFAULT 'day' CHECK ("basis" IN ('day', 'month'));
--> statement-breakpoint
ALTER TABLE "asset_document_lines" ADD COLUMN IF NOT EXISTS "new_basis" varchar(5) CHECK ("new_basis" IS NULL OR "new_basis" IN ('day', 'month'));
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "asset_photos" (
  "id" serial PRIMARY KEY,
  "org_id" integer NOT NULL,
  "asset_id" integer NOT NULL REFERENCES "fixed_assets"("id") ON DELETE CASCADE,
  "type" varchar(20) NOT NULL,
  "data" bytea NOT NULL,
  "created_by" integer,
  "created_at" timestamp NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "asset_photos_asset_idx" ON "asset_photos" ("org_id", "asset_id", "id");
