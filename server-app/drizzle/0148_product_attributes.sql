-- Product attributes: choices made when selling (side dishes, extras) with an extra price each, or
-- (with variants) the size and colour that make a product of their own.
CREATE TABLE IF NOT EXISTS "product_attributes" (
  "id" serial PRIMARY KEY,
  "org_id" integer NOT NULL,
  "name" varchar(100) NOT NULL,
  -- How the till shows its values: one of them, or any number of them.
  "display" varchar(10) NOT NULL DEFAULT 'pills' CHECK ("display" IN ('radio', 'pills', 'select', 'color', 'multi')),
  -- never: a choice and a price only; instant: every combination is a product at once; dynamic: when first sold or bought.
  "create_variant" varchar(10) NOT NULL DEFAULT 'never' CHECK ("create_variant" IN ('never', 'instant', 'dynamic')),
  "sort" integer NOT NULL DEFAULT 0,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "product_attributes_org_name_uidx" ON "product_attributes" ("org_id", "name");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "product_attribute_values" (
  "id" serial PRIMARY KEY,
  "org_id" integer NOT NULL,
  "attribute_id" integer NOT NULL REFERENCES "product_attributes"("id") ON DELETE CASCADE,
  "name" varchar(100) NOT NULL,
  "extra_price" numeric(14,2) NOT NULL DEFAULT 0 CHECK ("extra_price" >= 0),
  "color" varchar(20) NOT NULL DEFAULT '',
  "sort" integer NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "product_attribute_values_attr_idx" ON "product_attribute_values" ("attribute_id", "sort");
--> statement-breakpoint
-- A product's attributes: which of the values it takes (none listed: all), and whether a choice is a must.
CREATE TABLE IF NOT EXISTS "product_attribute_lines" (
  "id" serial PRIMARY KEY,
  "org_id" integer NOT NULL,
  "product_id" integer NOT NULL REFERENCES "products"("id") ON DELETE CASCADE,
  "attribute_id" integer NOT NULL REFERENCES "product_attributes"("id") ON DELETE CASCADE,
  "required" boolean NOT NULL DEFAULT false,
  "value_ids" integer[] NOT NULL DEFAULT '{}',
  "sort" integer NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "product_attribute_lines_uidx" ON "product_attribute_lines" ("product_id", "attribute_id");
--> statement-breakpoint
-- A variant is a product of its own, made of a template product and one value of each of its variant attributes.
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "variant_of" integer REFERENCES "products"("id") ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "variant_values" integer[];
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "products_variant_of_idx" ON "products" ("variant_of") WHERE "variant_of" IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "products_variant_values_uidx" ON "products" ("variant_of", "variant_values") WHERE "variant_of" IS NOT NULL;
