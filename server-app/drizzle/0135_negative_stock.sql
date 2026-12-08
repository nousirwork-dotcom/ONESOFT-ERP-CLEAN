-- A branch that may sell and issue before its purchases are entered: its quantities go below zero.
ALTER TABLE "warehouses" ADD COLUMN IF NOT EXISTS "allow_negative_stock" boolean NOT NULL DEFAULT false;
-- A product's own rule, before its branch's; null follows the branch.
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "negative_stock" boolean;
