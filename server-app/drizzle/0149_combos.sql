-- Combos: a meal at a set price, made of a choice from each of its groups (the burger, the drink, the side).
-- Each choice is a product of its own, taken from its stock, with an extra price.
CREATE TABLE IF NOT EXISTS "combo_groups" (
  "id" serial PRIMARY KEY,
  "org_id" integer NOT NULL,
  "name" varchar(100) NOT NULL,
  "sort" integer NOT NULL DEFAULT 0,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "combo_groups_org_name_uidx" ON "combo_groups" ("org_id", "name");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "combo_group_items" (
  "id" serial PRIMARY KEY,
  "org_id" integer NOT NULL,
  "group_id" integer NOT NULL REFERENCES "combo_groups"("id") ON DELETE CASCADE,
  "product_id" integer NOT NULL REFERENCES "products"("id") ON DELETE CASCADE,
  "extra_price" numeric(14,2) NOT NULL DEFAULT 0 CHECK ("extra_price" >= 0),
  "sort" integer NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "combo_group_items_uidx" ON "combo_group_items" ("group_id", "product_id");
--> statement-breakpoint
-- A combo product's groups, in the order the till asks them.
CREATE TABLE IF NOT EXISTS "product_combo_lines" (
  "id" serial PRIMARY KEY,
  "org_id" integer NOT NULL,
  "product_id" integer NOT NULL REFERENCES "products"("id") ON DELETE CASCADE,
  "group_id" integer NOT NULL REFERENCES "combo_groups"("id") ON DELETE CASCADE,
  "sort" integer NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "product_combo_lines_uidx" ON "product_combo_lines" ("product_id", "group_id");
