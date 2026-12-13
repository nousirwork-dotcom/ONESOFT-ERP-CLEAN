-- Sites (docs/BRANCH_SITES_AND_OWNERSHIP_DESIGN.md, phase 1).
--
-- A site is the head office (id 0) or a branch. Each warehouse and each book
-- belongs to a site: a book names its own, or takes its warehouse's; a
-- warehouse with none belongs to the head office. Only the site's database
-- adds, edits or deletes documents in the book. Until a branch database is
-- registered on its site (node_id), the head office keeps managing the
-- site's books.
--
-- Replaces sync_warehouse_owners (0101): each owning device becomes a site
-- registered with that device, and its warehouses move to it.

CREATE TABLE IF NOT EXISTS "sync_sites" (
  "id" smallint PRIMARY KEY CHECK ("id" >= 0),
  "code" varchar(10) NOT NULL,
  "name" varchar(150) NOT NULL,
  "node_id" uuid,
  "status" varchar(10) NOT NULL DEFAULT 'active' CHECK ("status" IN ('active', 'stopped')),
  "registered_at" timestamptz,
  "last_seen_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "sync_sites_code_uidx" ON "sync_sites" (upper("code"));
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "sync_sites_node_uidx" ON "sync_sites" ("node_id") WHERE "node_id" IS NOT NULL;
--> statement-breakpoint
INSERT INTO "sync_sites" ("id", "code", "name") VALUES (0, 'HQ', 'المركز الرئيسي') ON CONFLICT ("id") DO NOTHING;
--> statement-breakpoint
ALTER TABLE "sync_node" ADD COLUMN IF NOT EXISTS "site_id" smallint NOT NULL DEFAULT 0 REFERENCES "sync_sites"("id");
--> statement-breakpoint
ALTER TABLE "warehouses" ADD COLUMN IF NOT EXISTS "site_id" smallint REFERENCES "sync_sites"("id");
--> statement-breakpoint
ALTER TABLE "document_journals" ADD COLUMN IF NOT EXISTS "site_id" smallint REFERENCES "sync_sites"("id");
--> statement-breakpoint

-- Each device that owned warehouses becomes a site registered with it. Warehouses
-- this database owned while not a branch server (standalone or center) stay with
-- the head office: this database is the head office.
DO $$
DECLARE
  owner record;
  next_id smallint := COALESCE((SELECT max("id") FROM "sync_sites"), 0);
  self_node uuid := (SELECT "node_id" FROM "sync_node" WHERE "id" = 1);
  self_branch boolean := (SELECT "role" = 'branch' FROM "sync_node" WHERE "id" = 1);
BEGIN
  IF to_regclass('public.sync_warehouse_owners') IS NULL THEN
    RETURN;
  END IF;
  FOR owner IN
    SELECT o."owner_node_id" AS node,
           min(o."assigned_at") AS since,
           -- The owner's name, unless it only said «this device»; then its first warehouse's.
           COALESCE(
             min(NULLIF(NULLIF(NULLIF(o."owner_name", ''), 'هذا الجهاز'), 'self')),
             min(w."name")
           ) AS label
    FROM "sync_warehouse_owners" o
    JOIN "warehouses" w ON w."id" = o."warehouse_id"
    WHERE o."owner_node_id" IS DISTINCT FROM self_node OR COALESCE(self_branch, false)
    GROUP BY o."owner_node_id"
    ORDER BY min(o."assigned_at"), o."owner_node_id"
  LOOP
    next_id := next_id + 1;
    INSERT INTO "sync_sites" ("id", "code", "name", "node_id", "registered_at")
    VALUES (next_id, 'B' || lpad(next_id::text, 2, '0'), left(owner.label, 150), owner.node, owner.since);
    UPDATE "warehouses" SET "site_id" = next_id
      WHERE "id" IN (SELECT "warehouse_id" FROM "sync_warehouse_owners" WHERE "owner_node_id" = owner.node);
    IF owner.node = self_node THEN
      UPDATE "sync_node" SET "site_id" = next_id WHERE "id" = 1;
    END IF;
  END LOOP;
END $$;
--> statement-breakpoint
DROP TABLE IF EXISTS "sync_warehouse_owners";
--> statement-breakpoint

-- The site a book belongs to: its own, else its warehouse's, else the head office.
CREATE OR REPLACE FUNCTION "onesoft_journal_site"(target_journal_id integer)
RETURNS smallint
LANGUAGE sql STABLE AS $$
  SELECT COALESCE(j."site_id", w."site_id", 0)::smallint
  FROM "document_journals" j
  LEFT JOIN "warehouses" w ON w."id" = j."warehouse_id"
  WHERE j."id" = target_journal_id
$$;
--> statement-breakpoint

-- Who may write from this database (0101, now by site):
--   standalone                                         -> anyone (no sync)
--   branch  + posting                                  -> refused: posting is done at the head office
--   branch  + book of this database's site             -> allowed (save / edit / delete)
--   center  + head office book                         -> allowed
--   center  + book of a site no database registered on -> allowed (the head office manages it until then)
--   center  + branch book + posting                    -> allowed (post / unpost the branch's documents)
--   anything else                                      -> read-only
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

-- A branch database never moves a book or a warehouse to another site: sites are set at the head office.
CREATE OR REPLACE FUNCTION "onesoft_site_change_guard"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  node_role text := (SELECT "role" FROM "sync_node" WHERE "id" = 1);
BEGIN
  IF COALESCE(current_setting('onesoft.sync_applying', true), '') = 'on' OR node_role IS DISTINCT FROM 'branch' THEN
    RETURN NEW;
  END IF;
  IF NEW."site_id" IS DISTINCT FROM OLD."site_id"
     OR (TG_TABLE_NAME = 'document_journals' AND NEW."warehouse_id" IS DISTINCT FROM OLD."warehouse_id") THEN
    RAISE EXCEPTION USING
      ERRCODE = 'OSJ01',
      MESSAGE = 'مواقع المخازن والدفاتر تُحدَّد في المركز الرئيسي فقط. هذا الجهاز سيرفر فرع.';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS "onesoft_site_change_guard_trg" ON "warehouses";
--> statement-breakpoint
CREATE TRIGGER "onesoft_site_change_guard_trg" BEFORE UPDATE ON "warehouses"
  FOR EACH ROW EXECUTE FUNCTION "onesoft_site_change_guard"();
--> statement-breakpoint
DROP TRIGGER IF EXISTS "onesoft_site_change_guard_trg" ON "document_journals";
--> statement-breakpoint
CREATE TRIGGER "onesoft_site_change_guard_trg" BEFORE UPDATE ON "document_journals"
  FOR EACH ROW EXECUTE FUNCTION "onesoft_site_change_guard"();
