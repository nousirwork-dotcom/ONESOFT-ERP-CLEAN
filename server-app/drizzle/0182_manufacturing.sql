-- Manufacturing. A product's components (its bill of materials, «بطاقة المكونات»): what one batch of
-- output_quantity takes. An item of type 'kit' («تجميع») has no stock of its own: selling it takes its
-- components. A production order issues components to work in progress and receives the made product at their cost.
CREATE TABLE IF NOT EXISTS "product_boms" (
  "id" serial PRIMARY KEY,
  "org_id" integer NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "product_id" integer NOT NULL REFERENCES "products"("id") ON DELETE CASCADE,
  "output_quantity" numeric(18, 4) NOT NULL DEFAULT 1,
  "notes" text,
  "updated_at" timestamp NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "product_boms_product_idx" ON "product_boms" ("org_id", "product_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "product_bom_lines" (
  "id" serial PRIMARY KEY,
  "bom_id" integer NOT NULL REFERENCES "product_boms"("id") ON DELETE CASCADE,
  "component_id" integer NOT NULL REFERENCES "products"("id") ON DELETE RESTRICT,
  "quantity" numeric(18, 4) NOT NULL,
  "waste_percent" numeric(7, 3) NOT NULL DEFAULT 0,
  "sort_order" integer NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "product_bom_lines_bom_idx" ON "product_bom_lines" ("bom_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "production_orders" (
  "id" serial PRIMARY KEY,
  "org_id" integer NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "order_number" varchar(50) NOT NULL,
  "journal_id" integer REFERENCES "document_journals"("id") ON DELETE SET NULL,
  "order_date" date NOT NULL,
  "product_id" integer NOT NULL REFERENCES "products"("id") ON DELETE RESTRICT,
  "quantity" numeric(18, 4) NOT NULL,
  "material_warehouse_id" integer NOT NULL REFERENCES "warehouses"("id") ON DELETE RESTRICT,
  "output_warehouse_id" integer NOT NULL REFERENCES "warehouses"("id") ON DELETE RESTRICT,
  -- A job made for one customer (a kitchen, a door): whom it is for.
  "customer_id" integer REFERENCES "customers"("id") ON DELETE SET NULL,
  "status" varchar(20) NOT NULL DEFAULT 'open',
  "issued_cost" numeric(18, 4) NOT NULL DEFAULT 0,
  "received_quantity" numeric(18, 4) NOT NULL DEFAULT 0,
  "received_cost" numeric(18, 4) NOT NULL DEFAULT 0,
  "notes" text,
  "user_id" integer REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp NOT NULL DEFAULT now(),
  "updated_at" timestamp NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "production_orders_number_idx" ON "production_orders" ("org_id", "order_number");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "production_order_lines" (
  "id" serial PRIMARY KEY,
  "order_id" integer NOT NULL REFERENCES "production_orders"("id") ON DELETE CASCADE,
  "component_id" integer NOT NULL REFERENCES "products"("id") ON DELETE RESTRICT,
  "planned_quantity" numeric(18, 4) NOT NULL,
  "issued_quantity" numeric(18, 4) NOT NULL DEFAULT 0,
  "issued_cost" numeric(18, 4) NOT NULL DEFAULT 0,
  "sort_order" integer NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "production_order_lines_order_idx" ON "production_order_lines" ("order_id");
