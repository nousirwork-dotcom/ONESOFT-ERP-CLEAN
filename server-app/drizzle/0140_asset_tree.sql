-- Asset groups as a tree that numbers its assets; an asset keeps its own accounts, centers, warranty and insurance.
ALTER TABLE "asset_groups" ADD COLUMN IF NOT EXISTS "name2" varchar(150) NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE "asset_groups" ADD COLUMN IF NOT EXISTS "parent_id" integer REFERENCES "asset_groups"("id") ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE "asset_groups" ADD COLUMN IF NOT EXISTS "auto_serial" boolean NOT NULL DEFAULT true;
--> statement-breakpoint
ALTER TABLE "asset_groups" ADD COLUMN IF NOT EXISTS "first_number" bigint NOT NULL DEFAULT 1;
--> statement-breakpoint
ALTER TABLE "asset_groups" ADD COLUMN IF NOT EXISTS "last_number" bigint NOT NULL DEFAULT 99999;
--> statement-breakpoint
ALTER TABLE "asset_groups" ADD COLUMN IF NOT EXISTS "increment" integer NOT NULL DEFAULT 1 CHECK ("increment" BETWEEN 1 AND 1000);
--> statement-breakpoint
ALTER TABLE "asset_groups" ADD COLUMN IF NOT EXISTS "digits" integer NOT NULL DEFAULT 5 CHECK ("digits" BETWEEN 1 AND 12);
--> statement-breakpoint
ALTER TABLE "asset_groups" ADD COLUMN IF NOT EXISTS "current_seq" bigint NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "asset_groups_parent_idx" ON "asset_groups" ("parent_id");
--> statement-breakpoint
ALTER TABLE "fixed_assets" ADD COLUMN IF NOT EXISTS "name2" varchar(200) NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE "fixed_assets" ADD COLUMN IF NOT EXISTS "asset_account_id" integer REFERENCES "chart_of_accounts"("id") ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE "fixed_assets" ADD COLUMN IF NOT EXISTS "accumulated_account_id" integer REFERENCES "chart_of_accounts"("id") ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE "fixed_assets" ADD COLUMN IF NOT EXISTS "expense_account_id" integer REFERENCES "chart_of_accounts"("id") ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE "fixed_assets" ADD COLUMN IF NOT EXISTS "result_account_id" integer REFERENCES "chart_of_accounts"("id") ON DELETE SET NULL;
--> statement-breakpoint
-- Where its depreciation is spent; cost_center is the asset's own.
ALTER TABLE "fixed_assets" ADD COLUMN IF NOT EXISTS "expense_cost_center" varchar(100) NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE "fixed_assets" ADD COLUMN IF NOT EXISTS "manufacturer_no" varchar(100) NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE "fixed_assets" ADD COLUMN IF NOT EXISTS "warranty_date" date;
--> statement-breakpoint
ALTER TABLE "fixed_assets" ADD COLUMN IF NOT EXISTS "warranty_terms" varchar(300) NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE "fixed_assets" ADD COLUMN IF NOT EXISTS "insurance_policy" varchar(100) NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE "fixed_assets" ADD COLUMN IF NOT EXISTS "insurance_expiry" date;
--> statement-breakpoint
ALTER TABLE "fixed_assets" ADD COLUMN IF NOT EXISTS "market_value" numeric(18,2) NOT NULL DEFAULT 0 CHECK ("market_value" >= 0);
--> statement-breakpoint
-- A properties document may also move when depreciation starts.
ALTER TABLE "asset_document_lines" ADD COLUMN IF NOT EXISTS "new_start_date" date;
--> statement-breakpoint
-- Assets made before take their group's accounts as their own.
UPDATE "fixed_assets" a SET "asset_account_id" = g."asset_account_id", "accumulated_account_id" = g."accumulated_account_id", "expense_account_id" = g."expense_account_id", "result_account_id" = g."result_account_id"
  FROM "asset_groups" g WHERE g."id" = a."group_id" AND a."asset_account_id" IS NULL AND a."accumulated_account_id" IS NULL AND a."expense_account_id" IS NULL AND a."result_account_id" IS NULL;
