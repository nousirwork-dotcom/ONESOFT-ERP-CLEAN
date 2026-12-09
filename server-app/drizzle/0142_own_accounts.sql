-- Every customer, supplier and employee may have an account of its own in the chart, opened under
-- a parent set for its kind: its code is the parent's code and a serial, and entries name it directly.
ALTER TABLE "customers" ADD COLUMN IF NOT EXISTS "account_id" integer REFERENCES "chart_of_accounts"("id") ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE "suppliers" ADD COLUMN IF NOT EXISTS "account_id" integer REFERENCES "chart_of_accounts"("id") ON DELETE SET NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "own_account_settings" (
  "org_id" integer PRIMARY KEY REFERENCES "organizations"("id") ON DELETE CASCADE,
  "customer_parent_account_id" integer REFERENCES "chart_of_accounts"("id") ON DELETE SET NULL,
  "supplier_parent_account_id" integer REFERENCES "chart_of_accounts"("id") ON DELETE SET NULL,
  "serial_digits" integer NOT NULL DEFAULT 4 CHECK ("serial_digits" BETWEEN 2 AND 8),
  "open_on_save" boolean NOT NULL DEFAULT true
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "customers_account_idx" ON "customers" ("account_id") WHERE "account_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "suppliers_account_idx" ON "suppliers" ("account_id") WHERE "account_id" IS NOT NULL;
