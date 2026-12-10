-- A factory's setup for the cost of production statement (قائمة تكاليف الإنتاج): which accounts are its raw
-- materials, their purchases, its direct wages, its overheads and its work in progress, and its cost centre.
CREATE TABLE IF NOT EXISTS "production_cost_setups" (
  "id" serial PRIMARY KEY,
  "org_id" integer NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "name" varchar(255) NOT NULL,
  "cost_center_id" integer REFERENCES "cost_centers"("id") ON DELETE SET NULL,
  "material_account_ids" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "purchase_account_ids" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "labour_account_ids" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "overhead_account_ids" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "wip_account_ids" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "unit_name" varchar(50) NOT NULL DEFAULT 'وحدة',
  "notes" text,
  "created_at" timestamp NOT NULL DEFAULT now(),
  "updated_at" timestamp NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "production_cost_setups_org_idx" ON "production_cost_setups" ("org_id");
