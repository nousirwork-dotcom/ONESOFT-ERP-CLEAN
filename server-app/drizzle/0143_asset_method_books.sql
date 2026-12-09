-- How an asset wears down: straight-line, or declining by a yearly rate of what is left; a properties
-- document can change it from its date. Asset documents are numbered by their books.
ALTER TABLE "fixed_assets" ADD COLUMN IF NOT EXISTS "method" varchar(10) NOT NULL DEFAULT 'straight' CHECK ("method" IN ('straight', 'declining'));
--> statement-breakpoint
ALTER TABLE "fixed_assets" ADD COLUMN IF NOT EXISTS "rate" numeric(6,2) CHECK ("rate" IS NULL OR ("rate" > 0 AND "rate" <= 100));
--> statement-breakpoint
ALTER TABLE "asset_document_lines" ADD COLUMN IF NOT EXISTS "new_method" varchar(10) CHECK ("new_method" IS NULL OR "new_method" IN ('straight', 'declining'));
--> statement-breakpoint
ALTER TABLE "asset_document_lines" ADD COLUMN IF NOT EXISTS "new_rate" numeric(6,2) CHECK ("new_rate" IS NULL OR ("new_rate" > 0 AND "new_rate" <= 100));
--> statement-breakpoint
ALTER TABLE "asset_documents" ADD COLUMN IF NOT EXISTS "journal_id" integer REFERENCES "document_journals"("id") ON DELETE SET NULL;
