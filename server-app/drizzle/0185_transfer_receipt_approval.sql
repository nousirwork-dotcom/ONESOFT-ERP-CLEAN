-- «استلام التحويلات بموافقة» on a warehouse: a transfer voucher into it moves nothing when saved (the quantity stays in
-- the sending warehouse) until a user of the receiving warehouse, with the right, accepts it (the quantity moves from one
-- to the other and the voucher may post) or rejects it with a reason (nothing moves; the sender edits or deletes it).
-- receipt_status: NULL (no receiving approval), 'pending', 'accepted', 'rejected'.
ALTER TABLE "warehouses" ADD COLUMN IF NOT EXISTS "receive_approval" boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE "stock_vouchers" ADD COLUMN IF NOT EXISTS "receipt_status" varchar(10);
--> statement-breakpoint
ALTER TABLE "stock_vouchers" ADD COLUMN IF NOT EXISTS "receipt_decided_by" integer;
--> statement-breakpoint
ALTER TABLE "stock_vouchers" ADD COLUMN IF NOT EXISTS "receipt_decided_name" varchar(200);
--> statement-breakpoint
ALTER TABLE "stock_vouchers" ADD COLUMN IF NOT EXISTS "receipt_decided_at" timestamp;
--> statement-breakpoint
ALTER TABLE "stock_vouchers" ADD COLUMN IF NOT EXISTS "receipt_reason" varchar(500);
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "stock_vouchers" ADD CONSTRAINT "stock_vouchers_receipt_status_check" CHECK ("receipt_status" IN ('pending', 'accepted', 'rejected'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "stock_vouchers_receipt_pending_idx" ON "stock_vouchers" ("org_id", "to_warehouse_id") WHERE "receipt_status" = 'pending';
