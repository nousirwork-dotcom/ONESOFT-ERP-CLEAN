-- Handover modes (docs/BRANCH_SITES_AND_OWNERSHIP_DESIGN.md, phase 3).
--
-- Each book says when a branch's documents go to the head office:
--   immediate -> when saved      hour -> an hour after the first save
--   day       -> a day after it  weekly -> at the book's weekday and time
--   manual    -> when the branch hands them over
-- The time is set once, at the first save: editing never extends it. When it
-- comes the document locks on the branch at once (even offline), and the
-- branch server's job hands it over. Only branch servers are concerned.

ALTER TABLE "document_journals" ADD COLUMN IF NOT EXISTS "transfer_mode" varchar(10) NOT NULL DEFAULT 'manual'
  CHECK ("transfer_mode" IN ('immediate', 'hour', 'day', 'weekly', 'manual'));
--> statement-breakpoint
ALTER TABLE "document_journals" ADD COLUMN IF NOT EXISTS "transfer_weekday" smallint NOT NULL DEFAULT 6
  CHECK ("transfer_weekday" BETWEEN 0 AND 6);
--> statement-breakpoint
ALTER TABLE "document_journals" ADD COLUMN IF NOT EXISTS "transfer_time" time NOT NULL DEFAULT '00:00';
--> statement-breakpoint
DO $$
DECLARE
  doc text;
BEGIN
  FOREACH doc IN ARRAY ARRAY['sales_invoices', 'purchase_invoices', 'journal_entries', 'stock_vouchers',
                             'receipt_vouchers', 'payment_vouchers', 'inventory_counts'] LOOP
    EXECUTE format('ALTER TABLE %I ADD COLUMN IF NOT EXISTS "transfer_due_at" timestamptz', doc);
    EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON %I ("transfer_due_at") WHERE "owner_site_id" <> 0', doc || '_transfer_due_idx', doc);
  END LOOP;
END $$;
--> statement-breakpoint

-- When a document saved now in this book goes to the head office (NULL: by hand).
CREATE OR REPLACE FUNCTION "onesoft_transfer_due_at"(target_journal_id integer, saved timestamptz)
RETURNS timestamptz
LANGUAGE plpgsql STABLE AS $$
DECLARE
  book record;
  at timestamptz;
BEGIN
  SELECT "transfer_mode", "transfer_weekday", "transfer_time" INTO book FROM "document_journals" WHERE "id" = target_journal_id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  CASE book."transfer_mode"
    WHEN 'immediate' THEN RETURN saved;
    WHEN 'hour' THEN RETURN saved + interval '1 hour';
    WHEN 'day' THEN RETURN saved + interval '1 day';
    WHEN 'weekly' THEN
      at := date_trunc('day', saved)
        + make_interval(days => ((book."transfer_weekday" - extract(dow FROM saved)::int + 7) % 7))
        + book."transfer_time";
      IF at <= saved THEN
        at := at + interval '7 days';
      END IF;
      RETURN at;
    ELSE RETURN NULL;
  END CASE;
END;
$$;
--> statement-breakpoint

-- The row guard (0164) with the review time: a branch's document is due at
-- its book's time, and locks on the branch from then on.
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
    NEW."transfer_due_at" := CASE WHEN node_role = 'branch'
      THEN "onesoft_transfer_due_at"((to_jsonb(NEW) ->> journal_column)::integer, now()) END;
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

  -- The review time is over: the document is the head office's, even before the job hands it over.
  -- (Within the transaction that saved it, now() is its own first-save time, so saving is never refused.)
  IF node_role = 'branch' AND OLD."transfer_due_at" IS NOT NULL AND OLD."transfer_due_at" < now() THEN
    RAISE EXCEPTION USING
      ERRCODE = 'OSJ01',
      MESSAGE = 'انتهى وقت المراجعة في الفرع: المستند يُسلَّم للمركز الرئيسي، ولا يُعدَّل ولا يُحذف من الفرع.',
      DETAIL = format('table=%s id=%s due=%s', TG_TABLE_NAME, OLD."id", OLD."transfer_due_at");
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

-- Hands over every document of this branch whose time has come. Returns how many.
CREATE OR REPLACE FUNCTION "onesoft_transfer_due"() RETURNS integer
LANGUAGE plpgsql AS $$
DECLARE
  doc text;
  due record;
  moved integer := 0;
BEGIN
  IF (SELECT "role" FROM "sync_node" WHERE "id" = 1) IS DISTINCT FROM 'branch' THEN
    RETURN 0;
  END IF;
  FOREACH doc IN ARRAY ARRAY['sales_invoices', 'purchase_invoices', 'journal_entries', 'stock_vouchers',
                             'receipt_vouchers', 'payment_vouchers', 'inventory_counts'] LOOP
    FOR due IN EXECUTE format(
      'SELECT "id" FROM %I WHERE "owner_site_id" = "onesoft_self_site"() AND "owner_site_id" <> 0
         AND "transfer_due_at" IS NOT NULL AND "transfer_due_at" < now() ORDER BY "transfer_due_at", "id"', doc)
    LOOP
      IF "onesoft_transfer_to_head_office"(doc, due."id", NULL) THEN
        moved := moved + 1;
      END IF;
    END LOOP;
  END LOOP;
  RETURN moved;
END;
$$;
--> statement-breakpoint

-- Documents a branch still owns get their time from now, by their book's mode
-- (not from when they were made, so nothing locks all at once).
DO $$
DECLARE
  spec record;
BEGIN
  PERFORM set_config('onesoft.sync_applying', 'on', true);
  FOR spec IN SELECT * FROM (VALUES
      ('sales_invoices', 'journal_id'), ('purchase_invoices', 'journal_id'), ('journal_entries', 'journal_id'),
      ('stock_vouchers', 'source_journal_id'), ('receipt_vouchers', 'journal_id'), ('payment_vouchers', 'journal_id'),
      ('inventory_counts', 'journal_id')
    ) AS t(doc, journal_column)
  LOOP
    EXECUTE format('UPDATE %1$I SET "transfer_due_at" = "onesoft_transfer_due_at"(%2$I, now())
                    WHERE "owner_site_id" <> 0 AND "transfer_due_at" IS NULL', spec.doc, spec.journal_column);
  END LOOP;
  PERFORM set_config('onesoft.sync_applying', 'off', true);
END $$;
