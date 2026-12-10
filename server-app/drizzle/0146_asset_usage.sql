-- A production machine wears down by its working hours: its normal and its most hours a day, the cost of
-- an hour, and where its idle time goes. A depreciation document gives each machine the hours it worked.
ALTER TABLE "fixed_assets" DROP CONSTRAINT IF EXISTS "fixed_assets_basis_check";
--> statement-breakpoint
ALTER TABLE "fixed_assets" ADD CONSTRAINT "fixed_assets_basis_check" CHECK ("basis" IN ('day', 'month', 'usage'));
--> statement-breakpoint
ALTER TABLE "asset_document_lines" DROP CONSTRAINT IF EXISTS "asset_document_lines_new_basis_check";
--> statement-breakpoint
ALTER TABLE "asset_document_lines" ADD CONSTRAINT "asset_document_lines_new_basis_check" CHECK ("new_basis" IS NULL OR "new_basis" IN ('day', 'month', 'usage'));
--> statement-breakpoint
ALTER TABLE "fixed_assets" ADD COLUMN IF NOT EXISTS "usage_rate" numeric(6,2) NOT NULL DEFAULT 0 CHECK ("usage_rate" >= 0 AND "usage_rate" <= 24);
--> statement-breakpoint
ALTER TABLE "fixed_assets" ADD COLUMN IF NOT EXISTS "usage_max" numeric(6,2) NOT NULL DEFAULT 0 CHECK ("usage_max" >= 0 AND "usage_max" <= 24);
--> statement-breakpoint
ALTER TABLE "fixed_assets" ADD COLUMN IF NOT EXISTS "hour_cost" numeric(14,2) NOT NULL DEFAULT 0 CHECK ("hour_cost" >= 0);
--> statement-breakpoint
ALTER TABLE "fixed_assets" ADD COLUMN IF NOT EXISTS "idle_account_id" integer REFERENCES "chart_of_accounts"("id") ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE "fixed_assets" ADD COLUMN IF NOT EXISTS "idle_cost_center" varchar(100) NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE "asset_document_lines" ADD COLUMN IF NOT EXISTS "usage_hours" numeric(10,2) CHECK ("usage_hours" IS NULL OR "usage_hours" >= 0);
