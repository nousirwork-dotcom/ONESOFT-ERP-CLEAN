-- Discounts, second part: customer groups, a product's own discount and limit,
-- draft rules, and the purchase tier each customer holds.

CREATE TABLE IF NOT EXISTS "customer_groups" (
  "id" serial PRIMARY KEY,
  "org_id" integer NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "name" varchar(200) NOT NULL,
  CONSTRAINT "customer_groups_name_uq" UNIQUE ("org_id", "name")
);
ALTER TABLE "customers" ADD COLUMN IF NOT EXISTS "group_id" integer REFERENCES "customer_groups"("id") ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS "customers_group_idx" ON "customers" ("group_id");

ALTER TABLE "products"
  ADD COLUMN IF NOT EXISTS "default_discount" numeric(5, 2) NOT NULL DEFAULT 0,
  -- NULL: no limit of its own.
  ADD COLUMN IF NOT EXISTS "max_discount" numeric(5, 2),
  ADD COLUMN IF NOT EXISTS "no_promotions" boolean NOT NULL DEFAULT false;

ALTER TABLE "discount_rules" ADD COLUMN IF NOT EXISTS "state" varchar(10) NOT NULL DEFAULT 'active' CHECK ("state" IN ('draft', 'active', 'paused'));
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'discount_rules' AND column_name = 'is_active') THEN
    UPDATE "discount_rules" SET "state" = 'paused' WHERE NOT "is_active";
    ALTER TABLE "discount_rules" DROP COLUMN "is_active";
  END IF;
END $$;

-- The tier a customer reached, kept while the rule says it is not taken away.
CREATE TABLE IF NOT EXISTS "customer_tiers" (
  "rule_id" integer NOT NULL REFERENCES "discount_rules"("id") ON DELETE CASCADE,
  "customer_id" integer NOT NULL REFERENCES "customers"("id") ON DELETE CASCADE,
  "min_amount" numeric(18, 4) NOT NULL,
  "since" date NOT NULL,
  PRIMARY KEY ("rule_id", "customer_id")
);
