-- The item movement statement read every stock voucher for each of an item's movements (to find the voucher
-- the posting made for an invoice), and all movements to find one item's: 11 s for an item with 2,000 moves.
CREATE INDEX IF NOT EXISTS "stock_vouchers_source_idx" ON "stock_vouchers" ("org_id", "source_doc_type", "source_doc_id") WHERE "source_doc_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "pending_stock_movements_product_idx" ON "pending_stock_movements" ("org_id", "product_id", "movement_date");
