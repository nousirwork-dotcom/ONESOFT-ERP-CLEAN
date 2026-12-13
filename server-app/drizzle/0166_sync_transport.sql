-- Sync transport (docs/BRANCH_SITES_AND_OWNERSHIP_DESIGN.md §11, phases 4 and 5).
--
-- * Each site has its own range of record ids (site N: from N × 100,000,000),
--   so a record keeps one id in every database and links need no translation.
--   At most 20 branch sites (integer ids).
-- * A branch server holds its site's secret key; the head office keeps its hash.
-- * Every recorded change knows its site (the book's), so the head office sends
--   a branch only its own documents, and master data to all.
-- * Master data (products, customers, the chart, books, users …) is recorded too.
--   A branch's customer or supplier reaches the head office, which relays it to
--   the other branches.
-- * onesoft_sync_apply applies one received change by the table's primary key.
-- * A stopped branch saves nothing.

ALTER TABLE "sync_sites" ADD COLUMN IF NOT EXISTS "key_hash" text;
--> statement-breakpoint
ALTER TABLE "sync_sites" ADD COLUMN IF NOT EXISTS "clock_skew_seconds" integer;
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sync_sites_id_max') THEN
    ALTER TABLE "sync_sites" ADD CONSTRAINT "sync_sites_id_max" CHECK ("id" <= 20);
  END IF;
END $$;
--> statement-breakpoint
ALTER TABLE "sync_node" ADD COLUMN IF NOT EXISTS "site_key" text;
--> statement-breakpoint
ALTER TABLE "sync_node" ADD COLUMN IF NOT EXISTS "pull_cursor" bigint NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE "sync_node" ADD COLUMN IF NOT EXISTS "clock_skew_seconds" integer;
--> statement-breakpoint
ALTER TABLE "sync_node" ADD COLUMN IF NOT EXISTS "last_push_at" timestamptz;
--> statement-breakpoint
ALTER TABLE "sync_node" ADD COLUMN IF NOT EXISTS "last_pull_at" timestamptz;
--> statement-breakpoint
ALTER TABLE "sync_node" ADD COLUMN IF NOT EXISTS "last_error" text;
--> statement-breakpoint
ALTER TABLE "sync_outbox" ALTER COLUMN "global_id" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "sync_outbox" ADD COLUMN IF NOT EXISTS "site_id" smallint;
--> statement-breakpoint
ALTER TABLE "sync_outbox" ADD COLUMN IF NOT EXISTS "origin_site" smallint;
--> statement-breakpoint
ALTER TABLE "sync_outbox" ADD COLUMN IF NOT EXISTS "is_master" boolean NOT NULL DEFAULT false;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sync_outbox_pull_idx" ON "sync_outbox" ("id", "site_id", "is_master");
--> statement-breakpoint

-- The master data every database shares (set at the head office; customers and suppliers also at branches).
CREATE OR REPLACE FUNCTION "onesoft_sync_master_tables"() RETURNS text[]
LANGUAGE sql IMMUTABLE AS $$
  SELECT ARRAY['products', 'product_groups', 'units', 'customers', 'customer_groups', 'suppliers',
               'chart_of_accounts', 'cost_centers', 'currencies', 'tax_definitions', 'payment_methods',
               'document_journals', 'document_voucher_types', 'warehouses', 'warehouse_account_links', 'sync_sites',
               'users', 'user_groups', 'user_group_members', 'user_warehouse_assignments', 'permission_sets',
               'posting_rules', 'posting_settings', 'discount_rules', 'own_account_settings', 'hr_settings']
$$;
--> statement-breakpoint

-- The site a recorded row belongs to: its book's, or its document's; NULL when unknown
-- (it then goes with the other changes of its transaction).
CREATE OR REPLACE FUNCTION "onesoft_sync_row_site"(table_name text, row_data jsonb) RETURNS smallint
LANGUAGE plpgsql STABLE AS $$
DECLARE
  book integer;
BEGIN
  CASE table_name
    WHEN 'sales_invoices', 'purchase_invoices', 'journal_entries', 'receipt_vouchers', 'payment_vouchers', 'inventory_counts' THEN
      book := (row_data ->> 'journal_id')::integer;
    WHEN 'stock_vouchers' THEN
      book := (row_data ->> 'source_journal_id')::integer;
    WHEN 'sales_invoice_items', 'sales_invoice_payments' THEN
      SELECT "journal_id" INTO book FROM "sales_invoices" WHERE "id" = (row_data ->> 'invoice_id')::integer;
    WHEN 'purchase_invoice_items' THEN
      SELECT "journal_id" INTO book FROM "purchase_invoices" WHERE "id" = (row_data ->> 'invoice_id')::integer;
    WHEN 'journal_entry_lines' THEN
      SELECT "journal_id" INTO book FROM "journal_entries" WHERE "id" = (row_data ->> 'entry_id')::integer;
    WHEN 'stock_voucher_items' THEN
      SELECT "source_journal_id" INTO book FROM "stock_vouchers" WHERE "id" = (row_data ->> 'voucher_id')::integer;
    WHEN 'inventory_count_items' THEN
      SELECT "journal_id" INTO book FROM "inventory_counts" WHERE "id" = (row_data ->> 'count_id')::integer;
    ELSE
      RETURN NULL;
  END CASE;
  IF book IS NULL THEN
    RETURN NULL;
  END IF;
  RETURN "onesoft_journal_site"(book);
END;
$$;
--> statement-breakpoint

-- Records one row change (0100), now with its site; master data too. A change
-- applied from a branch is recorded again at the head office only for master
-- data (to relay it to the other branches), marked with the branch it came from.
CREATE OR REPLACE FUNCTION "onesoft_sync_capture"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  node_role text;
  row_json jsonb;
  master boolean := TG_TABLE_NAME = ANY ("onesoft_sync_master_tables"());
  relay text := NULLIF(current_setting('onesoft.relay_from_site', true), '');
BEGIN
  IF COALESCE(current_setting('onesoft.sync_applying', true), '') = 'on' AND NOT (master AND relay IS NOT NULL) THEN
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

  INSERT INTO "sync_outbox" ("table_name", "global_id", "operation", "row_data", "site_id", "origin_site", "is_master")
  VALUES (TG_TABLE_NAME, (row_json ->> 'global_id')::uuid, TG_OP, row_json,
          CASE WHEN master THEN NULL ELSE "onesoft_sync_row_site"(TG_TABLE_NAME, row_json) END,
          relay::smallint, master);
  RETURN NULL;
END;
$$;
--> statement-breakpoint
DO $$
DECLARE
  master text;
BEGIN
  FOREACH master IN ARRAY "onesoft_sync_master_tables"() LOOP
    IF to_regclass('public.' || quote_ident(master)) IS NOT NULL THEN
      EXECUTE format('DROP TRIGGER IF EXISTS "onesoft_sync_capture_trg" ON %I', master);
      EXECUTE format('CREATE TRIGGER "onesoft_sync_capture_trg" AFTER INSERT OR UPDATE OR DELETE ON %I '
                     'FOR EACH ROW EXECUTE FUNCTION "onesoft_sync_capture"()', master);
    END IF;
  END LOOP;
END $$;
--> statement-breakpoint

-- Applies one received change, by the table's primary key. The caller sets
-- onesoft.sync_applying = on for its transaction (no guard, no echo).
CREATE OR REPLACE FUNCTION "onesoft_sync_apply"(target text, operation text, row_data jsonb) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  rel regclass := to_regclass('public.' || quote_ident(target));
  key_cols text;
  all_cols text;
  set_cols text;
BEGIN
  IF rel IS NULL THEN
    RAISE EXCEPTION 'sync: unknown table %', target;
  END IF;
  SELECT string_agg(quote_ident(a.attname), ', ' ORDER BY array_position(i.indkey, a.attnum))
    INTO key_cols
    FROM pg_index i JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY (i.indkey)
    WHERE i.indrelid = rel AND i.indisprimary;
  IF key_cols IS NULL THEN
    RAISE EXCEPTION 'sync: table % has no primary key', target;
  END IF;
  SELECT string_agg(quote_ident(attname), ', ' ORDER BY attnum),
         string_agg(format('%1$I = EXCLUDED.%1$I', attname), ', ' ORDER BY attnum)
    INTO all_cols, set_cols
    FROM pg_attribute
    WHERE attrelid = rel AND attnum > 0 AND NOT attisdropped AND attgenerated = '';

  -- A book's counters only grow: the larger of the two, so a settings change never sends a counter back.
  IF target = 'document_journals' AND operation <> 'DELETE' THEN
    SELECT jsonb_set(jsonb_set(row_data,
             '{current_seq}', to_jsonb(GREATEST(COALESCE((row_data ->> 'current_seq')::bigint, 0), COALESCE(j."current_seq", 0)))),
             '{draft_current_seq}', to_jsonb(GREATEST(COALESCE((row_data ->> 'draft_current_seq')::bigint, 0), COALESCE(j."draft_current_seq", 0))))
      INTO row_data
      FROM (SELECT 1) one LEFT JOIN "document_journals" j ON j."id" = (row_data ->> 'id')::integer;
  END IF;

  IF operation = 'DELETE' THEN
    EXECUTE format('DELETE FROM %s WHERE (%s) = (SELECT %s FROM jsonb_populate_record(NULL::%s, $1))', rel, key_cols, key_cols, rel)
      USING row_data;
  ELSE
    EXECUTE format('INSERT INTO %s (%s) SELECT %s FROM jsonb_populate_record(NULL::%s, $1) ON CONFLICT (%s) DO UPDATE SET %s',
                   rel, all_cols, all_cols, rel, key_cols, set_cols)
      USING row_data;
  END IF;
END;
$$;
--> statement-breakpoint

-- Moves every id counter of this database into the site's range (site N: from N × 100,000,000).
-- A counter is found by the default of the column it feeds (nextval), owned or not.
CREATE OR REPLACE FUNCTION "onesoft_set_site_ranges"(site smallint) RETURNS integer
LANGUAGE plpgsql AS $$
DECLARE
  seq record;
  floor_value bigint := site::bigint * 100000000;
  moved integer := 0;
  current_max bigint;
BEGIN
  IF site < 1 OR site > 20 THEN
    RAISE EXCEPTION 'sync: a branch site is from 1 to 20 (got %)', site;
  END IF;
  FOR seq IN
    SELECT DISTINCT ON (seq_name) seq_name, table_name, column_name FROM (
      SELECT (regexp_match(pg_get_expr(d.adbin, d.adrelid), 'nextval\(''([^'']+)''::regclass\)'))[1]::regclass AS seq_name,
             c.oid::regclass AS table_name, a.attname AS column_name
      FROM pg_attrdef d
      JOIN pg_class c ON c.oid = d.adrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      JOIN pg_attribute a ON a.attrelid = d.adrelid AND a.attnum = d.adnum
      WHERE n.nspname = 'public' AND c.relkind = 'r' AND pg_get_expr(d.adbin, d.adrelid) LIKE 'nextval(%'
    ) found
    ORDER BY seq_name
  LOOP
    EXECUTE format('SELECT COALESCE(max(%I)::bigint, 0) FROM %s', seq.column_name, seq.table_name) INTO current_max;
    -- Only counters still below the range (an ever-growing bigint counter past it is left as is).
    IF current_max < floor_value THEN
      -- Marked as used at the value before the range, so the startup counter repair (which resets
      -- counters it reads as unused) keeps it; the next record still takes the first id of the range.
      PERFORM setval(seq.seq_name, floor_value - 1, true);
      moved := moved + 1;
    END IF;
  END LOOP;
  RETURN moved;
END;
$$;
--> statement-breakpoint

-- 0163's book guard, plus: a branch the head office stopped saves nothing.
CREATE OR REPLACE FUNCTION "onesoft_assert_journal_writable"(target_journal_id integer)
RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  node_role text;
  self_node uuid;
  self_site smallint;
  posting boolean := COALESCE(current_setting('onesoft.posting', true), '') = 'on';
  book_site smallint;
  book_label text;
  site_label text;
  site_node uuid;
BEGIN
  IF COALESCE(current_setting('onesoft.sync_applying', true), '') = 'on' THEN
    RETURN;
  END IF;

  SELECT "role", "node_id", "site_id" INTO node_role, self_node, self_site FROM "sync_node" WHERE "id" = 1;
  IF node_role IS NULL OR node_role = 'standalone' THEN
    RETURN;
  END IF;

  IF node_role = 'branch' AND EXISTS (SELECT 1 FROM "sync_sites" WHERE "id" = self_site AND "status" = 'stopped') THEN
    RAISE EXCEPTION USING
      ERRCODE = 'OSJ01',
      MESSAGE = 'أوقف المركز الرئيسي هذا الفرع: لا يُحفظ ولا يُعدَّل فيه شيء حتى يعيد تشغيله.';
  END IF;

  IF node_role = 'branch' AND posting THEN
    RAISE EXCEPTION USING
      ERRCODE = 'OSJ01',
      MESSAGE = 'الترحيل وإلغاء الترحيل يتمّان في المركز الرئيسي فقط. هذا الجهاز سيرفر فرع: احفظ المستند، وسيُرحَّل في المركز الرئيسي.',
      DETAIL = format('journal_id=%s this_node=%s role=branch posting=on', target_journal_id, self_node);
  END IF;

  IF target_journal_id IS NULL THEN
    RETURN;
  END IF;

  book_site := "onesoft_journal_site"(target_journal_id);
  SELECT "name" INTO book_label FROM "document_journals" WHERE "id" = target_journal_id;
  SELECT "name", "node_id" INTO site_label, site_node FROM "sync_sites" WHERE "id" = book_site;

  IF node_role = 'center' AND (book_site IS NULL OR book_site = 0 OR site_node IS NULL OR posting) THEN
    RETURN;
  END IF;
  IF node_role = 'branch' AND book_site = self_site AND self_site <> 0 THEN
    RETURN;
  END IF;

  RAISE EXCEPTION USING
    ERRCODE = 'OSJ01',
    MESSAGE = format(
      'الدفتر "%s" تابع لموقع «%s» — للعرض فقط، ولا يمكن الحفظ أو التعديل أو الحذف أو الترحيل فيه من هذا الجهاز.',
      COALESCE(book_label, target_journal_id::text),
      COALESCE(NULLIF(site_label, ''), 'المركز الرئيسي')
    ),
    DETAIL = format('journal_id=%s site_id=%s this_site=%s this_node=%s role=%s',
      target_journal_id, book_site, self_site, self_node, node_role);
END;
$$;
--> statement-breakpoint
ALTER TABLE "sync_inbox" ALTER COLUMN "global_id" DROP NOT NULL;
