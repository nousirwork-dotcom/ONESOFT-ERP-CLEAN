-- Branch journal ownership (phase 2, step 2a).
--
-- A branch is a warehouse: every document journal points at one through
-- document_journals.warehouse_id. When a warehouse is registered to a branch
-- server, that server is the only database allowed to write documents in the
-- warehouse's journals. Everywhere else, including the center and its
-- administrators, those journals are read-only. Journals with no warehouse,
-- and warehouses with no registered owner, belong to the center.
--
-- Branches only save; posting and unposting happen at the center, which may
-- post a branch's documents and generate entries in the branch's journals.
--
-- The rule is enforced by BEFORE triggers inside the database, so no screen,
-- API or permission can bypass it. The only exception is the sync service
-- applying changes that came from the owner (onesoft.sync_applying = on).
-- Standalone databases (the default) are never restricted.

CREATE TABLE IF NOT EXISTS "sync_warehouse_owners" (
  "warehouse_id" integer PRIMARY KEY REFERENCES "warehouses"("id") ON DELETE CASCADE,
  "owner_node_id" uuid NOT NULL,
  "owner_name" varchar(255) NOT NULL DEFAULT '',
  "assigned_at" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "sync_warehouse_owners_node_idx"
  ON "sync_warehouse_owners" ("owner_node_id");

-- Branches save, the center posts (decision 2026-12-06). Posting code marks its
-- transaction with `onesoft.posting = on`. Who may write from this database:
--   standalone                                   -> anyone (no sync)
--   branch  + posting                            -> refused: posting is done at the center
--   branch  + journal owned by self              -> allowed (save / edit / delete)
--   center  + journal owned by none              -> allowed (the center owns it)
--   center  + branch journal + posting           -> allowed (post / unpost the branch's documents)
--   anything else                                -> read-only
-- Documents with no journal are not attributed to a branch and stay allowed,
-- except that a branch never posts.
CREATE OR REPLACE FUNCTION "onesoft_assert_journal_writable"(target_journal_id integer)
RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  node_role text;
  self_node uuid;
  posting boolean := COALESCE(current_setting('onesoft.posting', true), '') = 'on';
  journal_warehouse integer;
  owner_node uuid;
  owner_label text;
  journal_label text;
BEGIN
  IF COALESCE(current_setting('onesoft.sync_applying', true), '') = 'on' THEN
    RETURN;
  END IF;

  SELECT "role", "node_id" INTO node_role, self_node FROM "sync_node" WHERE "id" = 1;
  IF node_role IS NULL OR node_role = 'standalone' THEN
    RETURN;
  END IF;

  IF node_role = 'branch' AND posting THEN
    RAISE EXCEPTION USING
      ERRCODE = 'OSJ01',
      MESSAGE = 'الترحيل وإلغاء الترحيل يتمّان في المركز فقط. هذا الجهاز سيرفر فرع: احفظ المستند، وسيُرحَّل في المركز.',
      DETAIL = format('journal_id=%s this_node=%s role=branch posting=on', target_journal_id, self_node);
  END IF;

  IF target_journal_id IS NULL THEN
    RETURN;
  END IF;

  SELECT "warehouse_id", "name" INTO journal_warehouse, journal_label
    FROM "document_journals" WHERE "id" = target_journal_id;
  SELECT "owner_node_id", "owner_name" INTO owner_node, owner_label
    FROM "sync_warehouse_owners" WHERE "warehouse_id" = journal_warehouse;

  IF node_role = 'center' AND (owner_node IS NULL OR posting) THEN
    RETURN;
  END IF;
  IF node_role = 'branch' AND owner_node = self_node THEN
    RETURN;
  END IF;

  RAISE EXCEPTION USING
    ERRCODE = 'OSJ01',
    MESSAGE = format(
      'الدفتر "%s" مملوك لـ %s — عرض فقط، ولا يمكن الحفظ أو التعديل أو الحذف أو الترحيل فيه من هذا الجهاز.',
      COALESCE(journal_label, target_journal_id::text),
      CASE WHEN owner_node IS NULL THEN 'المركز'
           ELSE COALESCE(NULLIF(owner_label, ''), 'فرع آخر') END
    ),
    DETAIL = format('journal_id=%s warehouse_id=%s owner_node=%s this_node=%s role=%s',
      target_journal_id, journal_warehouse, owner_node, self_node, node_role);
END;
$$;

-- Row guard: TG_ARGV[0] names the column that holds the document's journal.
-- On UPDATE both the old and the new journal are checked, so a document can
-- neither be edited inside nor moved out of a journal this node does not own.
CREATE OR REPLACE FUNCTION "onesoft_journal_owner_guard"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  journal_column text := TG_ARGV[0];
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    PERFORM "onesoft_assert_journal_writable"((to_jsonb(OLD) ->> journal_column)::integer);
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    PERFORM "onesoft_assert_journal_writable"((to_jsonb(NEW) ->> journal_column)::integer);
    RETURN NEW;
  END IF;
  RETURN OLD;
END;
$$;

DO $$
DECLARE
  guarded record;
BEGIN
  FOR guarded IN
    SELECT * FROM (VALUES
      ('sales_invoices', 'journal_id'),
      ('purchase_invoices', 'journal_id'),
      ('journal_entries', 'journal_id'),
      ('stock_vouchers', 'source_journal_id')
    ) AS t(table_name, journal_column)
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS "onesoft_journal_owner_guard_trg" ON %I', guarded.table_name);
    EXECUTE format(
      'CREATE TRIGGER "onesoft_journal_owner_guard_trg" BEFORE INSERT OR UPDATE OR DELETE ON %I '
      'FOR EACH ROW EXECUTE FUNCTION "onesoft_journal_owner_guard"(%L)',
      guarded.table_name,
      guarded.journal_column
    );
  END LOOP;
END $$;

-- Receipt and payment vouchers are synced too. They do not reference a
-- document journal yet, so they are not ownership-guarded until the voucher
-- screens choose a journal.
DO $$
DECLARE
  synced_table text;
BEGIN
  FOREACH synced_table IN ARRAY ARRAY['receipt_vouchers', 'payment_vouchers', 'vouchers']
  LOOP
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
