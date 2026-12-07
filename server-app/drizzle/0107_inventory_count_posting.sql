-- Inventory counts go through the posting engine.
--
-- A confirmed count moves the live quantity by the difference it found, and
-- posting values that difference at the warehouse average. Counts confirmed
-- before already changed the stock, so they count as posted. Counts are synced
-- and guarded by journal ownership like the other branch documents.

ALTER TABLE "inventory_counts"
  ADD COLUMN IF NOT EXISTS "is_posted" boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "posted_at" timestamp,
  ADD COLUMN IF NOT EXISTS "posting_seq" bigint,
  ADD COLUMN IF NOT EXISTS "journal_id" integer REFERENCES "document_journals"("id") ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS "generated_journal_entry_id" integer;
ALTER TABLE "inventory_count_items" ADD COLUMN IF NOT EXISTS "unit_cost" numeric(18, 4) NOT NULL DEFAULT 0;
UPDATE "inventory_counts" SET "is_posted" = false WHERE "status"::text = 'draft';

DO $$
DECLARE
  synced_table text;
BEGIN
  FOREACH synced_table IN ARRAY ARRAY['inventory_counts', 'inventory_count_items']
  LOOP
    EXECUTE format('ALTER TABLE %I ADD COLUMN IF NOT EXISTS "global_id" uuid', synced_table);
    EXECUTE format('UPDATE %I SET "global_id" = gen_random_uuid() WHERE "global_id" IS NULL', synced_table);
    EXECUTE format('ALTER TABLE %I ALTER COLUMN "global_id" SET DEFAULT gen_random_uuid()', synced_table);
    EXECUTE format('ALTER TABLE %I ALTER COLUMN "global_id" SET NOT NULL', synced_table);
    EXECUTE format('CREATE UNIQUE INDEX IF NOT EXISTS %I ON %I ("global_id")', synced_table || '_global_id_uidx', synced_table);
    EXECUTE format('DROP TRIGGER IF EXISTS "onesoft_sync_capture_trg" ON %I', synced_table);
    EXECUTE format(
      'CREATE TRIGGER "onesoft_sync_capture_trg" AFTER INSERT OR UPDATE OR DELETE ON %I '
      'FOR EACH ROW EXECUTE FUNCTION "onesoft_sync_capture"()', synced_table);
  END LOOP;
END $$;

DROP TRIGGER IF EXISTS "onesoft_journal_owner_guard_trg" ON "inventory_counts";
CREATE TRIGGER "onesoft_journal_owner_guard_trg" BEFORE INSERT OR UPDATE OR DELETE ON "inventory_counts"
  FOR EACH ROW EXECUTE FUNCTION "onesoft_journal_owner_guard"('journal_id');
