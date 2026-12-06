-- Branch sync foundation (phase 2, step 1).
--
-- * Every table of the sales and purchase save/post cycles gets a stable `global_id` (UUID)
--   so a row keeps one identity across the branch and the center databases.
--   The local serial `id` stays as-is for all existing code.
-- * `sync_node` holds this database's identity and role. A database is
--   'standalone' unless it is registered as a 'center' or a 'branch'.
-- * `sync_outbox` records every row change on those tables inside the same
--   transaction that made it, but only when this node is a center or branch,
--   so single-server customers see no behaviour change and no extra rows.
-- * `sync_inbox` remembers applied remote changes so a change is never applied
--   twice when a connection drops after apply and before acknowledgement.
-- * Inventory balances are derived from stock voucher items and are not synced.

CREATE TABLE IF NOT EXISTS "sync_node" (
  "id" smallint PRIMARY KEY DEFAULT 1 CHECK ("id" = 1),
  "node_id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "role" varchar(20) NOT NULL DEFAULT 'standalone'
    CHECK ("role" IN ('standalone', 'center', 'branch')),
  "center_url" text,
  "registered_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now()
);

INSERT INTO "sync_node" ("id") VALUES (1) ON CONFLICT ("id") DO NOTHING;

CREATE TABLE IF NOT EXISTS "sync_outbox" (
  "id" bigserial PRIMARY KEY,
  "change_id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "table_name" varchar(63) NOT NULL,
  "global_id" uuid NOT NULL,
  "operation" varchar(6) NOT NULL CHECK ("operation" IN ('INSERT', 'UPDATE', 'DELETE')),
  "row_data" jsonb NOT NULL,
  "tx_id" bigint NOT NULL DEFAULT txid_current(),
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "sent_at" timestamptz,
  "attempts" integer NOT NULL DEFAULT 0,
  "last_error" text
);

CREATE UNIQUE INDEX IF NOT EXISTS "sync_outbox_change_id_uidx" ON "sync_outbox" ("change_id");
CREATE INDEX IF NOT EXISTS "sync_outbox_unsent_idx" ON "sync_outbox" ("id") WHERE "sent_at" IS NULL;
CREATE INDEX IF NOT EXISTS "sync_outbox_tx_idx" ON "sync_outbox" ("tx_id");

CREATE TABLE IF NOT EXISTS "sync_inbox" (
  "change_id" uuid PRIMARY KEY,
  "source_node_id" uuid NOT NULL,
  "table_name" varchar(63) NOT NULL,
  "global_id" uuid NOT NULL,
  "applied_at" timestamptz NOT NULL DEFAULT now()
);

-- Records one row change. Remote changes applied by the sync service set
-- `onesoft.sync_applying = on` for their transaction so they are not echoed
-- back to where they came from.
CREATE OR REPLACE FUNCTION "onesoft_sync_capture"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  node_role text;
  row_json jsonb;
BEGIN
  IF COALESCE(current_setting('onesoft.sync_applying', true), '') = 'on' THEN
    RETURN NULL;
  END IF;

  SELECT "role" INTO node_role FROM "sync_node" WHERE "id" = 1;
  IF node_role IS NULL OR node_role NOT IN ('center', 'branch') THEN
    RETURN NULL;
  END IF;

  IF TG_OP = 'DELETE' THEN
    row_json := to_jsonb(OLD);
  ELSE
    row_json := to_jsonb(NEW);
    IF TG_OP = 'UPDATE' AND row_json = to_jsonb(OLD) THEN
      RETURN NULL;
    END IF;
  END IF;

  INSERT INTO "sync_outbox" ("table_name", "global_id", "operation", "row_data")
  VALUES (TG_TABLE_NAME, (row_json ->> 'global_id')::uuid, TG_OP, row_json);
  RETURN NULL;
END;
$$;

DO $$
DECLARE
  synced_table text;
BEGIN
  FOREACH synced_table IN ARRAY ARRAY[
    'sales_invoices',
    'sales_invoice_items',
    'sales_invoice_payments',
    'purchase_invoices',
    'purchase_invoice_items',
    'document_relations',
    'stock_vouchers',
    'stock_voucher_items',
    'journal_entries',
    'journal_entry_lines',
    'pending_account_movements',
    'pending_stock_movements',
    'unpost_audit'
  ]
  LOOP
    -- Added without a default first, so existing rows are backfilled
    -- explicitly before the column becomes NOT NULL.
    EXECUTE format('ALTER TABLE %I ADD COLUMN IF NOT EXISTS "global_id" uuid', synced_table);
    EXECUTE format('UPDATE %I SET "global_id" = gen_random_uuid() WHERE "global_id" IS NULL', synced_table);
    EXECUTE format('ALTER TABLE %I ALTER COLUMN "global_id" SET DEFAULT gen_random_uuid()', synced_table);
    EXECUTE format('ALTER TABLE %I ALTER COLUMN "global_id" SET NOT NULL', synced_table);
    EXECUTE format(
      'CREATE UNIQUE INDEX IF NOT EXISTS %I ON %I ("global_id")',
      synced_table || '_global_id_uidx',
      synced_table
    );
    EXECUTE format('DROP TRIGGER IF EXISTS "onesoft_sync_capture_trg" ON %I', synced_table);
    EXECUTE format(
      'CREATE TRIGGER "onesoft_sync_capture_trg" AFTER INSERT OR UPDATE OR DELETE ON %I '
      'FOR EACH ROW EXECUTE FUNCTION "onesoft_sync_capture"()',
      synced_table
    );
  END LOOP;
END $$;
