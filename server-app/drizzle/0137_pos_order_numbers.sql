-- The short number a customer is called by, one for an order: the kitchen's tickets and the receipt carry it.
ALTER TABLE "pos_orders" ADD COLUMN IF NOT EXISTS "number" integer;
--> statement-breakpoint
ALTER TABLE "pos_orders" ADD COLUMN IF NOT EXISTS "numbered_at" timestamptz;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "pos_orders_numbered_idx" ON "pos_orders" ("numbered_at") WHERE "number" IS NOT NULL;
--> statement-breakpoint
-- An order may have several tickets, and numbers start again from the first.
DROP INDEX IF EXISTS "pos_tickets_number_uidx";
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "pos_tickets_day_idx" ON "pos_tickets" ("warehouse_id", "day");
