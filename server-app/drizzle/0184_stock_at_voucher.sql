-- «خصم المخزون عند» on a sales, sales return, purchase or purchase return book: 'invoice' (the document moves the
-- stock and its cost when posted, as always) or 'voucher' (it moves nothing; a «سند صرف/توريد مخزني» made from it,
-- for the quantity that actually went or came, moves the stock and the cost). A stock voucher made from a document
-- names it in based_on_type / based_on_id.
ALTER TABLE "document_journals" ADD COLUMN IF NOT EXISTS "stock_at" varchar(10) NOT NULL DEFAULT 'invoice';
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "document_journals" ADD CONSTRAINT "document_journals_stock_at_check" CHECK ("stock_at" IN ('invoice', 'voucher'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
ALTER TABLE "stock_vouchers" ADD COLUMN IF NOT EXISTS "based_on_type" varchar(30);
--> statement-breakpoint
ALTER TABLE "stock_vouchers" ADD COLUMN IF NOT EXISTS "based_on_id" integer;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "stock_vouchers_based_on_idx" ON "stock_vouchers" ("org_id", "based_on_type", "based_on_id") WHERE "based_on_id" IS NOT NULL;
