-- Restaurants: a branch's tables, and what its kitchen is asked to make.
CREATE TABLE IF NOT EXISTS "pos_tables" (
  "id" serial PRIMARY KEY,
  "org_id" integer NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "warehouse_id" integer NOT NULL REFERENCES "warehouses"("id") ON DELETE CASCADE,
  "area" varchar(50) NOT NULL DEFAULT '',
  "name" varchar(50) NOT NULL,
  "seats" integer NOT NULL DEFAULT 4,
  "sort" integer NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS "pos_tables_branch_idx" ON "pos_tables" ("warehouse_id");
ALTER TABLE "pos_orders" ADD COLUMN IF NOT EXISTS "table_id" integer REFERENCES "pos_tables"("id") ON DELETE SET NULL;
-- Goes up with each saving, so two tills do not write over each other.
ALTER TABLE "pos_orders" ADD COLUMN IF NOT EXISTS "rev" integer NOT NULL DEFAULT 1;
CREATE UNIQUE INDEX IF NOT EXISTS "pos_orders_table_uidx" ON "pos_orders" ("table_id") WHERE "state" IN ('held', 'paying');
CREATE TABLE IF NOT EXISTS "pos_tickets" (
  "id" serial PRIMARY KEY,
  "org_id" integer NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "warehouse_id" integer NOT NULL REFERENCES "warehouses"("id") ON DELETE CASCADE,
  "order_uuid" uuid NOT NULL,
  -- From one again each day.
  "number" integer NOT NULL,
  "day" date NOT NULL,
  "title" varchar(150) NOT NULL DEFAULT '',
  "note" varchar(500) NOT NULL DEFAULT '',
  -- Only what is new since the order's last ticket; taken back when below zero.
  "lines" jsonb NOT NULL,
  "state" varchar(10) NOT NULL DEFAULT 'new' CHECK ("state" IN ('new', 'ready', 'done')),
  "at" timestamptz NOT NULL DEFAULT now(),
  "changed_at" timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "pos_tickets_number_uidx" ON "pos_tickets" ("warehouse_id", "day", "number");
CREATE INDEX IF NOT EXISTS "pos_tickets_order_idx" ON "pos_tickets" ("order_uuid");
