-- Receipt vouchers, payment vouchers and manual journal entries go through the
-- posting engine.
--
-- * Vouchers get is_posted / posted_at and the document book they were saved in
--   (guarded by journal ownership like the other documents). Every existing
--   voucher already took effect when saved, so it counts as posted.
-- * journal_status 'unposted': a manual entry that is saved and numbered but
--   not posted. It shows in the live balance only; a 'draft' shows nowhere.
-- * posting_seq: see 0104. Documents posted before are numbered by their
--   journal entry id.
-- * No posting_rules row for these types means "with saving", as before.

ALTER TYPE "journal_status" ADD VALUE IF NOT EXISTS 'unposted';

ALTER TABLE "receipt_vouchers"
  ADD COLUMN IF NOT EXISTS "is_posted" boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "posted_at" timestamp,
  ADD COLUMN IF NOT EXISTS "journal_id" integer REFERENCES "document_journals"("id") ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS "posting_seq" bigint;
ALTER TABLE "payment_vouchers"
  ADD COLUMN IF NOT EXISTS "is_posted" boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "posted_at" timestamp,
  ADD COLUMN IF NOT EXISTS "journal_id" integer REFERENCES "document_journals"("id") ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS "posting_seq" bigint;
ALTER TABLE "journal_entries" ADD COLUMN IF NOT EXISTS "posting_seq" bigint;

-- As in 0104: not a user's change, and every device runs it for itself.
DO $$
BEGIN
  PERFORM set_config('onesoft.sync_applying', 'on', true);
  UPDATE "receipt_vouchers" SET "posting_seq" = "journal_entry_id" WHERE "posting_seq" IS NULL;
  UPDATE "payment_vouchers" SET "posting_seq" = "journal_entry_id" WHERE "posting_seq" IS NULL;
  UPDATE "journal_entries" SET "posting_seq" = "id"
    WHERE "entry_type" = 'manual' AND "status"::text = 'posted' AND "posting_seq" IS NULL;
  PERFORM set_config('onesoft.sync_applying', '', true);
END $$;

SELECT setval('"posting_seq"', GREATEST(
  (SELECT last_value FROM "posting_seq"),
  COALESCE((SELECT max("id") FROM "journal_entries"), 1)
));

DO $$
DECLARE
  guarded text;
BEGIN
  FOREACH guarded IN ARRAY ARRAY['receipt_vouchers', 'payment_vouchers']
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS "onesoft_journal_owner_guard_trg" ON %I', guarded);
    EXECUTE format(
      'CREATE TRIGGER "onesoft_journal_owner_guard_trg" BEFORE INSERT OR UPDATE OR DELETE ON %I '
      'FOR EACH ROW EXECUTE FUNCTION "onesoft_journal_owner_guard"(''journal_id'')', guarded);
  END LOOP;
END $$;
