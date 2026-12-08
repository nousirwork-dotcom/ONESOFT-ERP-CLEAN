-- Automatic discounts: rules for customers, products, the whole invoice,
-- customers' accumulated purchases, offers and coupons. The shape of "terms"
-- is in src/services/discounts.ts. discount_uses keeps what each rule gave.

CREATE TABLE IF NOT EXISTS "discount_rules" (
  "id" serial PRIMARY KEY,
  "org_id" integer NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "name" varchar(200) NOT NULL,
  "kind" varchar(20) NOT NULL CHECK ("kind" IN ('customer', 'product', 'invoice', 'tier', 'offer', 'coupon')),
  "is_active" boolean NOT NULL DEFAULT true,
  "terms" jsonb NOT NULL,
  "updated_by" integer REFERENCES "users"("id") ON DELETE SET NULL,
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "discount_rules_org_idx" ON "discount_rules" ("org_id");
CREATE UNIQUE INDEX IF NOT EXISTS "discount_rules_coupon_uidx" ON "discount_rules" ("org_id", upper("terms" ->> 'code')) WHERE "kind" = 'coupon';

CREATE TABLE IF NOT EXISTS "discount_settings" (
  "org_id" integer PRIMARY KEY REFERENCES "organizations"("id") ON DELETE CASCADE,
  "settings" jsonb NOT NULL
);

CREATE TABLE IF NOT EXISTS "discount_uses" (
  "id" serial PRIMARY KEY,
  "org_id" integer NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "invoice_id" integer NOT NULL REFERENCES "sales_invoices"("id") ON DELETE CASCADE,
  "rule_id" integer REFERENCES "discount_rules"("id") ON DELETE SET NULL,
  "rule_name" varchar(200) NOT NULL,
  "amount" numeric(18, 4) NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "discount_uses_invoice_idx" ON "discount_uses" ("invoice_id");
CREATE INDEX IF NOT EXISTS "discount_uses_rule_idx" ON "discount_uses" ("rule_id");
CREATE INDEX IF NOT EXISTS "discount_uses_org_idx" ON "discount_uses" ("org_id", "created_at");

-- A fixed amount off an invoice is a fraction of a percent on its lines.
ALTER TABLE "sales_invoice_items" ALTER COLUMN "discount_percent" TYPE numeric(9, 6);
