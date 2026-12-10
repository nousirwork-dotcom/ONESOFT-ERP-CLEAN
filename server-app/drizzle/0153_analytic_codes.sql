-- Analytic codes (الأكواد التحليلية): what a movement is for (a project, a contract, a vehicle), across
-- accounts and cost centres. A tree, as Aswaq's; only a code that may be used is put on entry lines.
-- A code may name an account and a cost centre, filled on a line when it is chosen.
CREATE TABLE IF NOT EXISTS "analytic_codes" (
  "id" serial PRIMARY KEY,
  "org_id" integer NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "code" varchar(30) NOT NULL,
  "name" varchar(255) NOT NULL,
  "name2" varchar(255),
  "parent_id" integer REFERENCES "analytic_codes"("id") ON DELETE SET NULL,
  "level" integer NOT NULL DEFAULT 1,
  "usable" boolean NOT NULL DEFAULT true,
  "account_id" integer REFERENCES "chart_of_accounts"("id") ON DELETE SET NULL,
  "cost_center_id" integer REFERENCES "cost_centers"("id") ON DELETE SET NULL,
  "notes" text,
  "is_active" boolean NOT NULL DEFAULT true,
  "created_at" timestamp NOT NULL DEFAULT now(),
  "updated_at" timestamp NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "analytic_codes_org_idx" ON "analytic_codes" ("org_id", "is_active");
--> statement-breakpoint
ALTER TABLE "journal_entry_lines" ADD COLUMN IF NOT EXISTS "analytic_code_id" integer REFERENCES "analytic_codes"("id") ON DELETE SET NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "journal_entry_lines_analytic_idx" ON "journal_entry_lines" ("analytic_code_id") WHERE "analytic_code_id" IS NOT NULL;
