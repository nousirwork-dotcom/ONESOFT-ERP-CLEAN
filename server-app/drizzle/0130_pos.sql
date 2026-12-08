-- Point of sale: registers, the sessions they are opened for, and their orders.
-- A paid order is a sales invoice; this keeps which register and session it was.
CREATE TABLE IF NOT EXISTS "pos_registers" (
  "id" serial PRIMARY KEY,
  "org_id" integer NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "name" varchar(100) NOT NULL,
  "warehouse_id" integer NOT NULL REFERENCES "warehouses"("id"),
  "journal_id" integer NOT NULL REFERENCES "document_journals"("id"),
  "return_journal_id" integer REFERENCES "document_journals"("id"),
  "active" boolean NOT NULL DEFAULT true,
  "settings" jsonb NOT NULL DEFAULT '{}',
  -- What the server did by itself: the last automatic closing and reports.
  "status" jsonb NOT NULL DEFAULT '{}',
  "created_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "pos_registers_org_idx" ON "pos_registers" ("org_id");
CREATE TABLE IF NOT EXISTS "pos_sessions" (
  "id" serial PRIMARY KEY,
  "org_id" integer NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "register_id" integer NOT NULL REFERENCES "pos_registers"("id"),
  "opened_by" integer REFERENCES "users"("id") ON DELETE SET NULL,
  "opened_at" timestamptz NOT NULL DEFAULT now(),
  "opening_cash" numeric(18,2) NOT NULL DEFAULT 0,
  "closed_by" integer REFERENCES "users"("id") ON DELETE SET NULL,
  "closed_at" timestamptz,
  "expected_cash" numeric(18,2),
  "counted_cash" numeric(18,2),
  "note" varchar(500) NOT NULL DEFAULT ''
);
CREATE UNIQUE INDEX IF NOT EXISTS "pos_sessions_open_uidx" ON "pos_sessions" ("register_id") WHERE "closed_at" IS NULL;
CREATE INDEX IF NOT EXISTS "pos_sessions_org_idx" ON "pos_sessions" ("org_id", "opened_at");
CREATE TABLE IF NOT EXISTS "pos_orders" (
  -- Made by the till, so an order sent twice is saved once.
  "uuid" uuid PRIMARY KEY,
  "org_id" integer NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "session_id" integer NOT NULL REFERENCES "pos_sessions"("id") ON DELETE CASCADE,
  "state" varchar(10) NOT NULL CHECK ("state" IN ('held', 'paying', 'paid', 'cancelled')),
  "invoice_id" integer UNIQUE REFERENCES "sales_invoices"("id") ON DELETE SET NULL,
  "name" varchar(100) NOT NULL DEFAULT '',
  "cart" jsonb NOT NULL DEFAULT '{}',
  "total" numeric(18,2) NOT NULL DEFAULT 0,
  "order_type" varchar(50) NOT NULL DEFAULT '',
  "order_place" varchar(10) NOT NULL DEFAULT '',
  "kitchen_note" varchar(500) NOT NULL DEFAULT '',
  "internal_note" varchar(500) NOT NULL DEFAULT '',
  "user_id" integer REFERENCES "users"("id") ON DELETE SET NULL,
  -- The day at the shop, and when it was last changed.
  "day" date NOT NULL,
  "at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "pos_orders_session_idx" ON "pos_orders" ("session_id", "state");
CREATE INDEX IF NOT EXISTS "pos_orders_day_idx" ON "pos_orders" ("org_id", "day");
