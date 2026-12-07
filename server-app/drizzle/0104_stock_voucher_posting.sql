-- Manual stock vouchers (receipt, issue, transfer) go through the posting engine.
--
-- * stock_vouchers.is_posted / posted_at: a manual voucher is saved unposted
--   and its stock effect is provisional until it is posted. Every existing
--   voucher already took effect when saved, so it counts as posted.
-- * stock_vouchers.to_warehouse_id: the receiving warehouse of a transfer.
-- * posting_seq on the posting documents: the order they were posted in, which
--   "unpost back to a document" follows. Invoices posted before are numbered by
--   their journal entry id, which only grows.
-- * No posting_rules row for a stock voucher type means "with saving", so
--   vouchers keep taking effect at once until the rule is changed.

ALTER TABLE "stock_vouchers"
  ADD COLUMN IF NOT EXISTS "is_posted" boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "posted_at" timestamp,
  ADD COLUMN IF NOT EXISTS "to_warehouse_id" integer REFERENCES "warehouses"("id") ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS "posting_seq" bigint;
ALTER TABLE "sales_invoices" ADD COLUMN IF NOT EXISTS "posting_seq" bigint;
ALTER TABLE "purchase_invoices" ADD COLUMN IF NOT EXISTS "posting_seq" bigint;

CREATE SEQUENCE IF NOT EXISTS "posting_seq";

-- The backfill is not a user's change: it must not trip the journal ownership
-- guard, and every device runs it for itself, so it is not queued for sync.
DO $$
BEGIN
  PERFORM set_config('onesoft.sync_applying', 'on', true);
  UPDATE "sales_invoices" SET "posting_seq" = "posted_journal_entry_id" WHERE "is_posted" AND "posting_seq" IS NULL;
  UPDATE "purchase_invoices" SET "posting_seq" = "posted_journal_entry_id" WHERE "is_posted" AND "posting_seq" IS NULL;
  PERFORM set_config('onesoft.sync_applying', '', true);
END $$;

SELECT setval('"posting_seq"', GREATEST(
  (SELECT last_value FROM "posting_seq"),
  COALESCE((SELECT max("posting_seq") FROM "sales_invoices"), 1),
  COALESCE((SELECT max("posting_seq") FROM "purchase_invoices"), 1)
));
