-- An addition to an asset's cost may wear down on its own: its own life from its document's date, inside the
-- asset. A depreciation line then says what of it went to the asset and what to each such addition.
ALTER TABLE "asset_document_lines" ADD COLUMN IF NOT EXISTS "addition_life_months" integer CHECK ("addition_life_months" IS NULL OR ("addition_life_months" BETWEEN 1 AND 1200));
--> statement-breakpoint
ALTER TABLE "asset_document_lines" ADD COLUMN IF NOT EXISTS "parts" jsonb;
