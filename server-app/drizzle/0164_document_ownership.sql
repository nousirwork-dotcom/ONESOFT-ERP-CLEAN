-- Document ownership (docs/BRANCH_SITES_AND_OWNERSHIP_DESIGN.md, phase 2).
--
-- Every document has an owner: the site whose database added it. A branch
-- edits and deletes its documents until it hands them over to the head office
-- (site 0); from then on the head office reviews, edits and posts them, and
-- the branch only reads. The head office never posts a document it does not
-- own. Adding stays by book (0163): only the book's site adds in it.
--
-- Standalone databases (the default) are never restricted.

DO $$
DECLARE
  doc text;
BEGIN
  FOREACH doc IN ARRAY ARRAY['sales_invoices', 'purchase_invoices', 'journal_entries', 'stock_vouchers',
                             'receipt_vouchers', 'payment_vouchers', 'inventory_counts'] LOOP
    EXECUTE format('ALTER TABLE %I ADD COLUMN IF NOT EXISTS "owner_site_id" smallint NOT NULL DEFAULT 0 REFERENCES "sync_sites"("id")', doc);
    EXECUTE format('ALTER TABLE %I ADD COLUMN IF NOT EXISTS "first_saved_at" timestamptz', doc);
    EXECUTE format('ALTER TABLE %I ADD COLUMN IF NOT EXISTS "transferred_at" timestamptz', doc);
    EXECUTE format('ALTER TABLE %I ADD COLUMN IF NOT EXISTS "transferred_by" integer', doc);
  END LOOP;
END $$;
--> statement-breakpoint

-- Existing documents: posted ones are the head office's; the others belong to
-- their book's site when a branch database is registered on it, else to the
-- head office. Applied as the sync service would, so no guard and no outbox.
DO $$
DECLARE
  spec record;
BEGIN
  PERFORM set_config('onesoft.sync_applying', 'on', true);
  FOR spec IN SELECT * FROM (VALUES
      ('sales_invoices', 'journal_id', 'is_posted'),
      ('purchase_invoices', 'journal_id', 'is_posted'),
      ('stock_vouchers', 'source_journal_id', 'is_posted'),
      ('receipt_vouchers', 'journal_id', 'is_posted'),
      ('payment_vouchers', 'journal_id', 'is_posted'),
      ('inventory_counts', 'journal_id', 'is_posted'),
      ('journal_entries', 'journal_id', '(status::text = ''posted'')')
    ) AS t(doc, journal_column, posted)
  LOOP
    EXECUTE format(
      'UPDATE %1$I d SET first_saved_at = COALESCE(d.first_saved_at, d.created_at),
         owner_site_id = CASE WHEN %3$s THEN 0
           ELSE COALESCE((SELECT s.id FROM sync_sites s WHERE s.id = "onesoft_journal_site"(d.%2$I) AND s.node_id IS NOT NULL), 0) END',
      spec.doc, spec.journal_column, spec.posted);
  END LOOP;
  PERFORM set_config('onesoft.sync_applying', 'off', true);
END $$;
--> statement-breakpoint

-- The site this database works as: a branch server's own site, else the head office.
CREATE OR REPLACE FUNCTION "onesoft_self_site"() RETURNS smallint
LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN "role" = 'branch' THEN COALESCE("site_id", 0) ELSE 0 END::smallint FROM "sync_node" WHERE "id" = 1
$$;
--> statement-breakpoint

-- Row guard (replaces 0101's): adding is checked by book, editing, deleting
-- and posting by the document's owner.
--   INSERT          -> the owner is set to this database's site; the book must be writable here (0163)
--   UPDATE / DELETE -> the document must be owned here; a branch never posts
--   owner change    -> only a branch handing its own document over to the head office
--   moved to another book -> the new book must be writable here
CREATE OR REPLACE FUNCTION "onesoft_journal_owner_guard"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  journal_column text := TG_ARGV[0];
  node_role text;
  self_site smallint;
  old_owner smallint;
  owner_label text;
BEGIN
  IF COALESCE(current_setting('onesoft.sync_applying', true), '') = 'on' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;

  SELECT "role" INTO node_role FROM "sync_node" WHERE "id" = 1;
  self_site := "onesoft_self_site"();

  IF TG_OP = 'INSERT' THEN
    NEW."owner_site_id" := COALESCE(self_site, 0);
    NEW."first_saved_at" := COALESCE(NEW."first_saved_at", now());
    NEW."transferred_at" := NULL;
    NEW."transferred_by" := NULL;
    PERFORM "onesoft_assert_journal_writable"((to_jsonb(NEW) ->> journal_column)::integer);
    RETURN NEW;
  END IF;

  IF node_role IS NULL OR node_role = 'standalone' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;

  -- A branch never posts (0101).
  PERFORM "onesoft_assert_journal_writable"(NULL);

  old_owner := COALESCE(OLD."owner_site_id", 0);
  IF TG_OP = 'UPDATE' AND NEW."owner_site_id" IS DISTINCT FROM OLD."owner_site_id" THEN
    IF COALESCE(current_setting('onesoft.transferring', true), '') = 'on'
       AND node_role = 'branch' AND old_owner = self_site AND NEW."owner_site_id" = 0 THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION USING
      ERRCODE = 'OSJ01',
      MESSAGE = 'ملكية المستند لا تتغير إلا بتسليمه من فرعه إلى المركز الرئيسي.';
  END IF;

  IF old_owner IS DISTINCT FROM self_site THEN
    SELECT "name" INTO owner_label FROM "sync_sites" WHERE "id" = old_owner;
    RAISE EXCEPTION USING
      ERRCODE = 'OSJ01',
      MESSAGE = CASE
        WHEN node_role = 'center' THEN format(
          'المستند ملك «%s» ولم يُسلَّم للمركز الرئيسي بعد — للعرض فقط، ولا يُعدَّل ولا يُحذف ولا يُرحَّل حتى يُسلَّم.',
          COALESCE(NULLIF(owner_label, ''), 'فرع'))
        ELSE 'سُلِّم المستند للمركز الرئيسي — للعرض فقط، ولا يُعدَّل ولا يُحذف من الفرع.'
      END,
      DETAIL = format('table=%s id=%s owner_site=%s this_site=%s role=%s', TG_TABLE_NAME, OLD."id", old_owner, self_site, node_role);
  END IF;

  IF TG_OP = 'UPDATE'
     AND (to_jsonb(NEW) ->> journal_column) IS DISTINCT FROM (to_jsonb(OLD) ->> journal_column) THEN
    PERFORM "onesoft_assert_journal_writable"((to_jsonb(NEW) ->> journal_column)::integer);
  END IF;

  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint

-- A branch hands one of its documents over to the head office. Returns false
-- when the head office owns it already.
CREATE OR REPLACE FUNCTION "onesoft_transfer_to_head_office"(doc_table text, doc_id integer, by_user integer)
RETURNS boolean
LANGUAGE plpgsql AS $$
DECLARE
  owner smallint;
  node_role text := (SELECT "role" FROM "sync_node" WHERE "id" = 1);
BEGIN
  IF doc_table NOT IN ('sales_invoices', 'purchase_invoices', 'journal_entries', 'stock_vouchers',
                       'receipt_vouchers', 'payment_vouchers', 'inventory_counts') THEN
    RAISE EXCEPTION 'نوع مستند غير معروف: %', doc_table;
  END IF;
  EXECUTE format('SELECT "owner_site_id" FROM %I WHERE "id" = $1 FOR UPDATE', doc_table) INTO owner USING doc_id;
  IF owner IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'OSJ01', MESSAGE = 'المستند غير موجود.';
  END IF;
  IF owner = 0 THEN
    RETURN false;
  END IF;
  IF node_role IS DISTINCT FROM 'branch' OR owner <> "onesoft_self_site"() THEN
    RAISE EXCEPTION USING ERRCODE = 'OSJ01', MESSAGE = 'لا يسلِّم المستند للمركز الرئيسي إلا الفرع المالك له، من سيرفره.';
  END IF;
  PERFORM set_config('onesoft.transferring', 'on', true);
  EXECUTE format('UPDATE %I SET "owner_site_id" = 0, "transferred_at" = now(), "transferred_by" = $2 WHERE "id" = $1', doc_table)
    USING doc_id, by_user;
  PERFORM set_config('onesoft.transferring', 'off', true);
  RETURN true;
END;
$$;
