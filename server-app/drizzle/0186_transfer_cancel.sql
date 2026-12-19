-- A transfer waiting for the receiving warehouse (0185), or rejected by it, can be cancelled by its sender:
-- it stays on record as 'cancelled', moves nothing, and is neither edited nor posted again.
ALTER TABLE "stock_vouchers" DROP CONSTRAINT IF EXISTS "stock_vouchers_receipt_status_check";
--> statement-breakpoint
ALTER TABLE "stock_vouchers" ADD CONSTRAINT "stock_vouchers_receipt_status_check" CHECK ("receipt_status" IN ('pending', 'accepted', 'rejected', 'cancelled'));
